import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { DefinitionVersion } from "@factory/definition/api/types";
import { internalFailure } from "@factory/shared/retry";
import type { ChangeAroundActivity } from "../api/change-around-activity.ts";
import { lastAtWork } from "../domain/beginning.ts";
import { occurrenceAt } from "../domain/cessation.ts";
import { accept, type Inspection, judge, nextOf } from "../domain/judgement.ts";
import { outputProblems } from "../domain/output.ts";
import type { Process } from "../domain/process.ts";
import { mayJudge } from "../domain/recording.ts";
import { agentStepAt, type Run } from "../domain/run.ts";
import { isFailureOf, type Moment, resolveAt, stopForUnreadableProcess } from "../domain/stops.ts";
import type { Operation } from "./cease.ts";
import { changeAndHalt } from "./halt.ts";
import { endingWith, type Over, unlessStopped } from "./pass.ts";
import type { InUse } from "./in-use.ts";
import type { RunRepository, Supervisors } from "./ports.ts";
import { openOccurrences } from "./work.ts";

/** For an agent that stopped without delivering: what it left never becomes a version, and what is wrong is only that. */
const nothingToInspect: Inspection = { kind: "acceptable", version: null, change: null };

/** Takes each delivery to its judgement and, once its agent is proved to have stopped, to the result and to what comes after it. */
export function createAccept({
  runs,
  supervisors,
  inUse,
  definitionContent,
  changeAroundActivity,
  bytesOf,
  newId,
  now,
  wake,
}: {
  readonly runs: RunRepository;
  readonly supervisors: Supervisors;
  readonly inUse: InUse;
  readonly definitionContent: DefinitionContent;
  readonly changeAroundActivity: { readonly engineering: ChangeAroundActivity };
  /** The size of a text in UTF-8. */
  readonly bytesOf: (text: string) => number;
  readonly newId: () => string;
  readonly now: () => string;
  /** The loop has something new to do. */
  readonly wake: () => void;
}): {
  readonly objects: () => readonly string[];
  readonly plan: (object: string) => { readonly due: readonly Operation[] };
} {
  const moment = () => ({ now: now(), newId });

  const due = () =>
    openOccurrences(runs).flatMap(({ object, id, run, occurrence }) => {
      const { position, attempt, delivery } = occurrence;
      const phase = nextOf(run, position, (agent) => supervisors.get(agent)?.isHalted() === false);
      const asked = { position, attempt };
      if (phase === null || !mayJudge(run, runs.restriction(), asked)) return [];
      return [{ object, id, run, asked, phase, delivery: delivery! }];
    });
  type Due = ReturnType<typeof due>[number];

  /** What the delivery left, and what is wrong with its form. */
  async function examine(
    { id, run, asked, delivery }: Due,
    process: Process,
    signal: AbortSignal,
  ): Promise<{ readonly inspection: Inspection; readonly problems: readonly string[] }> {
    const { position } = asked;
    const { number, output } = delivery;
    const step = agentStepAt(process, run, position);
    const inspection =
      output === undefined
        ? nothingToInspect
        : await unlessStopped(signal, () =>
            changeAroundActivity.engineering.inspect({
              unit: run.request.unit,
              run: id,
              ...asked,
              sandbox: lastAtWork(run, position)!.sandbox,
              mayModify: step.modifiesChange,
              delivery: number,
            }),
          );
    if (inspection.kind !== "acceptable") return { inspection, problems: [] };
    const { change } = inspection;
    return {
      inspection,
      problems: outputProblems({ fields: step.result, output, change, bytesOf }),
    };
  }

  /**
   * Only if the delivery still waits for it. Otherwise nothing of what came counts, and it is asked again when it may be. A defect that kept it
   * from being recorded is over. Answers when to ask, if nothing was recorded: it may be due again already.
   */
  function record(
    { id, asked, delivery }: Due,
    change: (run: Run, moment: Moment) => Run,
  ): Over["again"] {
    let again: Over["again"] = { waitSeconds: 1 };
    changeAndHalt({ runs, supervisors }, id, (current, restriction) => {
      const last = occurrenceAt(current, asked.position).delivery;
      const isSame =
        last?.number === delivery.number && last.judgement?.kind === delivery.judgement?.kind;
      if (!isSame || !mayJudge(current, restriction, asked)) return current;
      again = undefined;
      return change(resolveAt(current, asked.position, isFailureOf("accept-result")), moment());
    });
    wake();
    return again;
  }

  async function run(found: Due, signal: AbortSignal): Promise<Over["again"]> {
    const { request } = found.run;
    const { position } = found.asked;
    const version = request.definition as DefinitionVersion;
    const content = await unlessStopped(signal, () => definitionContent.read({ version }));
    if (content.kind === "unreadable") return record(found, stopForUnreadableProcess);
    const process = content.definition.processes[request.process]!;
    if (found.phase === "accept")
      return record(found, (current, moment) => accept(current, position, process, moment));
    const { inspection, problems } = await examine(found, process, signal);
    return record(found, (current, moment) =>
      judge(current, position, inspection, problems, moment),
    );
  }

  return {
    objects: () => due().map(({ object }) => object),
    plan(asked) {
      const found = due().find(({ object }) => object === asked);
      if (!found) return { due: [] };
      const { phase, delivery } = found;
      return {
        due: [
          {
            name: "accept",
            mark: [found.asked.attempt, delivery.number, phase].join("/"),
            series: internalFailure,
            stopsWhenExhausted: true,
            run: (signal) =>
              inUse.during(found.id, () => endingWith(signal, () => run(found, signal))),
          },
        ],
      };
    },
  };
}
