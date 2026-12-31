import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { DefinitionVersion } from "@factory/definition/api/types";
import { internalFailure } from "@factory/shared/retry";
import type { PublishActivity, PublishAnswer } from "../api/publish-activity.ts";
import type { Position } from "../api/types.ts";
import { occurrenceAt } from "../domain/cessation.ts";
import { servingAttempt } from "../domain/preparation.ts";
import {
  applyAnswer,
  beginRequest,
  isWaitingToPublish,
  nextOfPublication,
  noteAnswer,
} from "../domain/publication.ts";
import type { Run } from "../domain/run.ts";
import { isFailureOf, type Moment, resolveAt, stopForUnreadableProcess } from "../domain/stops.ts";
import type { Authorize } from "./authorize.ts";
import type { Operation } from "./cease.ts";
import { operationNames } from "./defects.ts";
import { endingWith, type Over, type Pass, passOf, unlessStopped, untilHeld } from "./pass.ts";
import type { RunRepository } from "./ports.ts";
import { objectOfOccurrence, openOccurrences } from "./work.ts";

/** Asks for each publication that is due, once, finds out what became of the ones of before, and does what each answer means. */
export function createPublish({
  runs,
  authorize,
  definitionContent,
  publishActivity: { engineering },
  moment,
}: {
  readonly runs: RunRepository;
  readonly authorize: Authorize;
  readonly definitionContent: DefinitionContent;
  readonly publishActivity: { readonly engineering: PublishActivity };
  readonly moment: () => Moment;
}): {
  readonly objects: () => readonly string[];
  readonly plan: (object: string) => { readonly due: readonly Operation[] };
} {
  /** The activities whose last request this Controller made, or asked about. What another one made may have been lost with it, and so may its answer. */
  const known = new Set<string>();

  const due = () =>
    openOccurrences(runs).flatMap((found) => {
      const { object, run, occurrence } = found;
      const { publication } = occurrence;
      if (!publication) return [];
      const next = nextOfPublication(run, occurrence, runs.restriction(), known.has(object));
      return next === null ? [] : [{ ...found, publication, next }];
    });
  type Due = ReturnType<typeof due>[number];

  /** Who publishes, about the open attempt. */
  function engineeringOf({ id, run, position, occurrence }: Pass) {
    const { attempt, publication } = occurrence();
    const { version, title, body, show, request, phase } = publication!;
    return {
      object: objectOfOccurrence(id, position),
      phase,
      activity: { unit: run().request.unit, run: id, position, attempt },
      asked: { request, version, title, body, show },
    };
  }
  const note = ({ record, position }: Pass, attempt: number, answer: PublishAnswer) =>
    record((run) => noteAnswer(run, { position, attempt }, answer));

  /** What became of the request that another Controller made. */
  async function observe(pass: Pass): Promise<void> {
    const { object, phase, activity } = engineeringOf(pass);
    const answer = await unlessStopped(pass.signal, () => engineering.state(activity));
    if (answer.kind !== "unknown") note(pass, activity.attempt, answer);
    else if (phase === "applied")
      throw new Error(`nobody knows the publication of ${object} any more, and it was answered`);
    known.add(object);
  }

  /** Nothing waits between the last look at the orders and the request. */
  async function ask(pass: Pass): Promise<Over> {
    const before = engineeringOf(pass);
    if (before.phase !== "due" && !known.has(before.object)) await observe(pass);
    // Not after an answer, nor beside something that stops it.
    const over =
      (await authorize(pass)) ??
      pass.spent() ??
      pass.begin((run) => beginRequest(run, pass.position));
    if (over) return over;
    const { object, activity, asked } = engineeringOf(pass);
    known.add(object);
    try {
      const call = () => engineering.request({ ...activity, ...asked });
      note(pass, activity.attempt, await unlessStopped(pass.signal, call));
    } catch (error) {
      // It may have arrived.
      known.delete(object);
      throw error;
    }
    return { again: undefined };
  }

  async function apply({ id, run, occurrence, publication }: Due, signal: AbortSignal) {
    const { position } = occurrence;
    const { answer } = publication;
    const version = run.request.definition as DefinitionVersion;
    const content =
      answer!.kind === "done"
        ? await unlessStopped(signal, () => definitionContent.read({ version }))
        : null;
    if (content?.kind === "unreadable")
      return runs.update(id, (current) => stopForUnreadableProcess(current, moment()));
    const process = content && content.definition.processes[run.request.process]!;
    // An order may have come in the meantime.
    runs.update(id, (current, restriction) =>
      nextOfPublication(current, occurrenceAt(current, position), restriction, true) === "apply"
        ? applyAnswer(current, position, process, moment())
        : current,
    );
  }

  /** It got to an end, and a defect of before does not stop the activity any more. */
  function outlive(id: string, position: Position): void {
    const change = (run: Run) => resolveAt(run, position, isFailureOf("native-activity"));
    const run = runs.find(id) as Run;
    if (change(run) !== run) runs.update(id, change);
  }

  return {
    objects: () => due().map(({ object }) => object),
    plan(asked) {
      const found = due().find(({ object }) => object === asked);
      if (!found) return { due: [] };
      const { id, occurrence, publication, next } = found;
      const { position } = occurrence;
      const { request: number, answer, phase } = publication;
      const mark = [servingAttempt(occurrence), number, answer?.number ?? 0, phase].join("/");
      const deps = { runs, moment, isDue: isWaitingToPublish };
      return {
        due: [
          {
            name: operationNames["native-activity"],
            mark,
            series: internalFailure,
            stopsWhenExhausted: true,
            async run(signal) {
              const again = await endingWith(signal, async () => {
                if (next === "apply") return await apply(found, signal);
                return await untilHeld(() => ask(passOf({ id, position }, signal, deps)));
              });
              if (!again && !signal.aborted) outlive(id, position);
              return again;
            },
          },
        ],
      };
    },
  };
}
