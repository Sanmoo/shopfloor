import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { DefinitionVersion } from "@factory/definition/api/types";
import { internalFailure } from "@factory/shared/retry";
import type { Position } from "../api/types.ts";
import { isBeingLeft } from "../domain/cessation.ts";
import { delays } from "../domain/delays.ts";
import {
  beginPreparation,
  isWaitingForAgent,
  needEnvironment,
  servingAttempt,
} from "../domain/preparation.ts";
import { mayFinish } from "../domain/recording.ts";
import { agentStepAt, type Occurrence, type Run } from "../domain/run.ts";
import { outliveDefect, stopForUnreadableProcess } from "../domain/stops.ts";
import type { Authorize } from "./authorize.ts";
import type { Operation } from "./cease.ts";
import type { ChooseProfile } from "./choose-profile.ts";
import { createEquipment, type EquipmentNeighbors } from "./equip-sandbox.ts";
import { createSandboxRequests, type SandboxNeighbors } from "./obtain-sandbox.ts";
import type { StartAgent } from "./start-agent.ts";
import {
  type BoundActivity,
  endingWith,
  isOver,
  type Over,
  type Pass,
  passOf,
  untilHeld,
} from "./pass.ts";
import type { InUse } from "./in-use.ts";
import type { RunRepository, Supervisors } from "./ports.ts";

export const objectOfOccurrence = (run: string, position: Position): string =>
  `run/${run}/${position}`;

/** Of the runs that are not final, by the object of each one. */
export const openOccurrences = (runs: RunRepository): readonly OpenOccurrence[] =>
  runs
    .open()
    // A damaged record holds only its own run.
    .flatMap((found) => ("run" in found ? [found] : []))
    .flatMap(({ id, run }) =>
      run.occurrences.map((occurrence) => ({
        object: objectOfOccurrence(id, occurrence.position),
        id,
        run,
        occurrence,
      })),
    );
type OpenOccurrence = {
  readonly object: string;
  readonly id: string;
  readonly run: Run;
  readonly occurrence: Occurrence;
};

const waitingIn = (run: Run) => run.occurrences.filter((each) => isWaitingForAgent(run, each));

/** The objects of the activities that wait for an agent. */
export const objectsOf = (id: string, run: Run): readonly string[] =>
  waitingIn(run).map(({ position }) => objectOfOccurrence(id, position));

/** Takes each activity that is due to what its agent delivered, or to why the agent has to end. */
export function createWork(
  deps: {
    readonly runs: RunRepository;
    readonly supervisors: Supervisors;
    readonly inUse: InUse;
    readonly authorize: Authorize;
    readonly definitionContent: DefinitionContent;
    readonly chooseProfile: ChooseProfile;
    readonly startAgent: StartAgent;
    readonly newId: () => string;
    readonly now: () => string;
  } & SandboxNeighbors &
    EquipmentNeighbors,
): {
  readonly objects: () => readonly string[];
  readonly plan: (object: string) => { readonly due: readonly Operation[] };
} {
  const { runs, supervisors, inUse } = deps;
  const moment = () => ({ now: deps.now(), newId: deps.newId });
  const obtainSandbox = createSandboxRequests(deps);
  const { checkSandbox, equipSandbox } = createEquipment(deps);

  async function readActivity(pass: Pass): Promise<BoundActivity | Over> {
    const { request } = pass.run();
    const version = request.definition as DefinitionVersion;
    const content = await pass.ask(() => deps.definitionContent.read({ version }));
    if (content.kind === "unreadable") {
      pass.record(stopForUnreadableProcess);
      return { again: undefined };
    }
    const { definition } = content;
    const step = agentStepAt(definition.processes[request.process]!, pass.run(), pass.position);
    return { step, definition };
  }

  /** Without an environment, asks for one. With one, opens the attempt that is going to use it. Without balance, neither. */
  function begin(pass: Pass, { modifiesChange }: BoundActivity["step"]): Over | null {
    const withoutBalance = pass.spent();
    if (withoutBalance) return withoutBalance;
    const { allocation, need, sandbox } = pass.run();
    if (allocation === null)
      return (need === null ? pass.begin(needEnvironment) : null) ?? pass.wait(delays.allocation);
    if (sandbox && pass.occurrence().isAttemptOpen) return null;
    return pass.begin((run, now) => beginPreparation(run, pass.position, modifiesChange, now));
  }

  async function work(pass: Pass): Promise<Over> {
    const unauthorized = await deps.authorize(pass);
    if (unauthorized) return unauthorized;
    const activity = await readActivity(pass);
    if (isOver(activity)) return activity;
    const chosen = await deps.chooseProfile(pass, activity);
    if (isOver(chosen)) return chosen;
    // Before an attempt opens: what is known only now would spend it.
    const notBegun = (await checkSandbox(pass)) ?? begin(pass, activity.step);
    if (notBegun) return notBegun;
    const sandbox = await obtainSandbox(pass);
    if (isOver(sandbox)) return sandbox;
    const equipped = await equipSandbox(pass, activity, sandbox.resource);
    if (isOver(equipped)) return equipped;
    return await deps.startAgent(pass, activity, equipped);
  }

  /** It got to an end, and a defect of before does not stop the activity any more. */
  function outlive(id: string, position: Position): void {
    const change = (run: Run) => outliveDefect(run, position, "run-activity", moment());
    const run = runs.find(id) as Run;
    if (change(run) !== run) runs.update(id, change);
  }

  /** The agent that is still there, and has to hear why what it delivered came back. */
  function correcting(run: Run, { position, attempt, delivery }: Occurrence) {
    if (delivery?.judgement?.kind !== "returned") return undefined;
    if (!mayFinish(run, runs.restriction(), { position, attempt })) return undefined;
    const agent = run.invocations.find(({ endedAt }) => endedAt === null);
    const supervisor = agent?.end === null ? supervisors.get(agent.id) : undefined;
    // Halted without an end, it hears nothing more: its end could not be recorded, and comes first.
    if (!supervisor || supervisor.isHalted()) return undefined;
    const { text } = delivery.judgement;
    return {
      async correct(signal: AbortSignal): Promise<Over["again"]> {
        await supervisor.turn({ kind: "correct", text }, signal);
        return undefined;
      },
    };
  }

  const due = () =>
    openOccurrences(runs).flatMap((found) => {
      const { run, occurrence } = found;
      const correction = correcting(run, occurrence);
      return correction || isWaitingForAgent(run, occurrence) ? [{ ...found, correction }] : [];
    });

  return {
    objects: () => due().map(({ object }) => object),
    plan(asked) {
      const found = due().find(({ object }) => object === asked);
      if (!found) return { due: [] };
      const { id, run, occurrence, correction } = found;
      const { position } = occurrence;
      const served = run.invocations.filter((each) => each.position === position);
      const turns = served.flatMap((each) => each.turns);
      return {
        due: [
          {
            name: "work",
            mark: [servingAttempt(occurrence), served.length, turns.length].join("/"),
            series: internalFailure,
            stopsWhenExhausted: true,
            async run(signal) {
              // It did not begin: the sandbox began to be left in the meantime.
              if (isBeingLeft(runs.find(id) as Run)) return { waitSeconds: 1 };
              inUse.begun.add(asked);
              let again: Over["again"];
              try {
                again = await inUse.during(id, () =>
                  endingWith(signal, () =>
                    correction
                      ? correction.correct(signal)
                      : untilHeld(() => work(passOf({ id, position }, signal, { runs, moment }))),
                  ),
                );
              } finally {
                if (!again) inUse.begun.delete(asked);
              }
              if (!again && !signal.aborted) outlive(id, position);
              return again;
            },
          },
        ],
      };
    },
  };
}
