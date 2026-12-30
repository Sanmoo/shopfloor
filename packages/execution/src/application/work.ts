import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { ModelQueue } from "@factory/definition/api/model-queue";
import type { DefinitionVersion } from "@factory/definition/api/types";
import { internalFailure } from "@factory/shared/retry";
import type { AdvanceAuthorization } from "../api/advance-authorization.ts";
import type { Position } from "../api/types.ts";
import { advance } from "../domain/advance.ts";
import { delayOf, delays } from "../domain/delays.ts";
import {
  beginPreparation,
  followQueue,
  goOn,
  isWaitingForAgent,
  needEnvironment,
  servingAttempt,
} from "../domain/preparation.ts";
import type { AgentStep } from "../domain/process.ts";
import type { Run } from "../domain/run.ts";
import { stopForMissingAgent, stopForUnreadableProcess } from "../domain/stops.ts";
import type { Operation } from "./cease.ts";
import { createEquipment, type EquipmentNeighbors } from "./equip-sandbox.ts";
import { createSandboxRequests, type SandboxNeighbors } from "./obtain-sandbox.ts";
import { type BoundActivity, Held, isOver, type Over, type Pass, passOf } from "./pass.ts";
import type { RunRepository } from "./ports.ts";

export const objectOfOccurrence = (run: string, position: Position): string =>
  `run/${run}/${position}`;

const waitingIn = (run: Run) => run.occurrences.filter((each) => isWaitingForAgent(run, each));

/** The objects of the activities that wait for an agent. */
export const objectsOf = (id: string, run: Run): readonly string[] =>
  waitingIn(run).map(({ position }) => objectOfOccurrence(id, position));

/** Takes each activity that is due to the point where its agent can begin. */
export function createWork(
  deps: {
    readonly runs: RunRepository;
    readonly advanceAuthorization: { readonly steering: AdvanceAuthorization };
    readonly operatingCondition: OperatingCondition;
    readonly definitionContent: DefinitionContent;
    readonly modelQueue: ModelQueue;
    readonly newId: () => string;
    readonly now: () => string;
  } & SandboxNeighbors &
    EquipmentNeighbors,
): {
  readonly objects: () => readonly string[];
  readonly plan: (object: string) => { readonly due: readonly Operation[] };
} {
  const { runs } = deps;
  const moment = () => ({ now: deps.now(), newId: deps.newId });
  const obtainSandbox = createSandboxRequests(deps);
  const { checkSandbox, equipSandbox } = createEquipment(deps);

  /** Whether it may go on, from what is recorded and from who answers for the Work and for the Installation. */
  async function authorize({ id, run, ask, wait }: Pass): Promise<Over | null> {
    const { request } = run();
    const { steering } = deps.advanceAuthorization;
    const answer = await ask(() => steering.check({ unit: request.unit, run: id }));
    switch (answer.kind) {
      case "no":
        return wait(delayOf("authorization-denied", answer.reason));
      case "inconclusive":
        return wait(delays.authorization);
      case "yes": {
        const condition = await ask(() => deps.operatingCondition.check({ act: "start" }));
        return condition.kind === "withheld" ? wait(delays.stopping) : null;
      }
    }
  }

  async function readActivity(pass: Pass): Promise<BoundActivity | Over> {
    const { request, occurrences, decisions } = pass.run();
    const version = request.definition as DefinitionVersion;
    const content = await pass.ask(() => deps.definitionContent.read({ version }));
    if (content.kind === "unreadable") {
      pass.record(stopForUnreadableProcess);
      return { again: undefined };
    }
    const { definition } = content;
    const { due } = advance(definition.processes[request.process]!, "implement", {
      results: new Map(
        occurrences.flatMap(({ position, result }) => (result ? [[position, result]] : [])),
      ),
      decisions: new Map(decisions.map((each) => [each.position, each])),
    });
    // What waits for an agent is due, and is not a publication.
    const { step } = due.find(({ position }) => position === pass.position)!;
    return { step: step as AgentStep, definition };
  }

  /** The queue of the agent, and the one of each agent that it may call: always the applied ones. */
  async function readQueues(pass: Pass, { step, definition }: BoundActivity): Promise<Over | null> {
    const ids: string[] = [];
    for (const agent of [step.agent, ...definition.agents[step.agent]!.delegates]) {
      const queue = await pass.ask(() => deps.modelQueue.current({ agent }));
      switch (queue.kind) {
        case "nothing-applied":
          return pass.wait(delays.definition);
        case "agent-missing":
          pass.record((run, now) => stopForMissingAgent(run, pass.position, agent, now));
          return { again: undefined };
        case "offered":
          ids.push(queue.id);
      }
    }
    const [id] = ids as [string];
    if (pass.occurrence().queue?.id !== id)
      pass.record((run) => followQueue(run, pass.position, id));
    return null;
  }

  /** Without an environment, asks for one. With one, opens the attempt that is going to use it. */
  function begin(pass: Pass): Over | null {
    const { allocation, need, sandbox } = pass.run();
    if (allocation === null)
      return (need === null ? pass.begin(needEnvironment) : null) ?? pass.wait(delays.allocation);
    if (sandbox && pass.occurrence().isAttemptOpen) return null;
    return pass.begin((run, now) => beginPreparation(run, pass.position, now));
  }

  async function work(pass: Pass): Promise<Over> {
    const unauthorized = await authorize(pass);
    if (unauthorized) return unauthorized;
    const activity = await readActivity(pass);
    if (isOver(activity)) return activity;
    const withoutModel = await readQueues(pass, activity);
    if (withoutModel) return withoutModel;
    // Before an attempt opens: what is known only now would spend it.
    const notBegun = (await checkSandbox(pass)) ?? begin(pass);
    if (notBegun) return notBegun;
    const sandbox = await obtainSandbox(pass);
    if (isOver(sandbox)) return sandbox;
    const unequipped = await equipSandbox(pass, activity, sandbox.resource);
    if (unequipped) return unequipped;
    if (pass.occurrence().delay) pass.settle((run) => goOn(run, pass.position));
    return { again: { waitSeconds: 60 } };
  }

  const waiting = () =>
    runs
      .open()
      // A damaged record holds only its own run.
      .flatMap((found) => ("run" in found ? [found] : []))
      .flatMap(({ id, run }) => waitingIn(run).map((occurrence) => ({ id, run, occurrence })));

  return {
    objects: () =>
      waiting().map(({ id, occurrence }) => objectOfOccurrence(id, occurrence.position)),
    plan(object) {
      const found = waiting().find(
        ({ id, occurrence }) => objectOfOccurrence(id, occurrence.position) === object,
      );
      if (!found) return { due: [] };
      const { id, run, occurrence } = found;
      const { position } = occurrence;
      const served = run.invocations.filter((each) => each.position === position);
      const turns = served.flatMap((each) => each.turns);
      return {
        due: [
          {
            name: "work",
            mark: [servingAttempt(occurrence), served.length, turns.length].join("/"),
            series: internalFailure,
            async run(signal) {
              try {
                return (await work(passOf({ id, position }, signal, { runs, moment }))).again;
              } catch (error) {
                if (error instanceof Held) return error.over.again;
                // The loop stops, and nothing waits for what was asked.
                if (signal.aborted && error === signal.reason) return undefined;
                throw error;
              }
            },
          },
        ],
      };
    },
  };
}
