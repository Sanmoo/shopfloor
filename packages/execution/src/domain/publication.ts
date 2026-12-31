import type { PublishAnswer } from "../api/publish-activity.ts";
import type { Fact, NativeDetails, Position, StopCause } from "../api/types.ts";
import { changeOccurrence, failAttempt, occurrenceAt } from "./cessation.ts";
import { goOnFrom, isUnreadable } from "./judgement.ts";
import { isStopped, servingAttempt } from "./preparation.ts";
import type { Process } from "./process.ts";
import { type Asked, mayAnswer, mayFinish, type Restriction } from "./recording.ts";
import type { Occurrence, Publication, Run } from "./run.ts";
import {
  isFailureOf,
  type Moment,
  publicationDetails,
  resolveAt,
  stopForPublication,
} from "./stops.ts";

const changePublication = (run: Run, position: Position, change: Partial<Publication>): Run =>
  changeOccurrence(run, position, (each) => ({
    ...each,
    publication: each.publication && { ...each.publication, ...change },
  }));

/** Whether who publishes is still at it. */
export const isUnderWay = ({ publication }: Occurrence): boolean =>
  publication?.answer?.kind === "under-way" &&
  // Otherwise it is the answer to a request before the last one.
  (publication.phase === "answered" || publication.phase === "applied");

/** Whether the next thing of the run is to ask for this publication, now or when what delays it goes away. */
export const isWaitingToPublish = (run: Run, { position, publication }: Occurrence): boolean =>
  (publication?.phase === "due" || publication?.phase === "asked") &&
  !isStopped(run, position, "native-activity");

/**
 * What a publication waits for. `apply`: the newest answer has something to change. `ask`: a request, or the question whether it arrived. `isKnown`:
 * whether this Controller already heard of the last request. null: something else comes first, or an answer that nobody has yet.
 */
export function nextOfPublication(
  run: Run,
  occurrence: Occurrence,
  restriction: Restriction,
  isKnown: boolean,
): "ask" | "apply" | null {
  const { publication, result } = occurrence;
  if (!publication || result !== null || run.level.level === "ended") return null;
  if (publication.phase === "answered")
    return mayFinish(run, restriction, occurrence) && !isUnreadable(run) ? "apply" : null;
  const isUnheard = publication.phase !== "due" && !isKnown;
  return isUnheard || isWaitingToPublish(run, occurrence) ? "ask" : null;
}

/** One that was recorded, and that nobody ever got, begins again as it was. */
export const beginRequest = (run: Run, position: Position): Run =>
  changeOccurrence(run, position, (each) => ({
    ...each,
    attempt: servingAttempt(each),
    isAttemptOpen: true,
    delay: null,
    publication: each.publication && {
      ...each.publication,
      request: each.publication.request + (each.publication.phase === "due" ? 1 : 0),
      phase: "asked",
    },
  }));

/** In the same attempt. A newer answer that did not count yet may say that something was sent: it comes first. */
export const askAgain = (run: Run, position: Position): Run =>
  occurrenceAt(run, position).publication?.phase === "applied"
    ? changePublication(run, position, { phase: "due" })
    : run;

/** At any level, and only one that is newer than the last. Otherwise, the run as it was. */
export function noteAnswer(run: Run, asked: Asked, answer: PublishAnswer): Run {
  const { position } = asked;
  const known = occurrenceAt(run, position)?.publication?.answer;
  if (!mayAnswer(run, { ...asked, number: answer.number, last: known?.number ?? 0 })) return run;
  return changePublication(run, position, { answer, phase: "answered" });
}

/** What the answer before this one did, or a defect until it came. */
const isOver = (cause: StopCause) =>
  cause.details?.kind === "native" || isFailureOf("native-activity")(cause);

type Why = { readonly fact: Fact; readonly details: NativeDetails | null };

/** What the last answer does to the activity. `process`: only `done` needs it. */
export function applyAnswer(
  run: Run,
  position: Position,
  process: Process | null,
  moment: Moment,
): Run {
  const occurrence = occurrenceAt(run, position);
  const { answer, version } = occurrence.publication as Publication & { answer: PublishAnswer };
  const applied = (change: Partial<Occurrence> = {}, phase: Publication["phase"] = "applied") =>
    changePublication(
      changeOccurrence(resolveAt(run, position, isOver), position, (each) => ({
        ...each,
        isAttemptOpen: true,
        delay: null,
        waiting: null,
        ...change,
      })),
      position,
      { phase },
    );
  const stop = (stopped: Run, code: Parameters<typeof stopForPublication>[2]["code"], why: Why) =>
    stopForPublication(stopped, occurrence, { ...why, code }, moment);
  switch (answer.kind) {
    case "under-way":
      return applied();
    case "uncertain": {
      const since = occurrence.waiting?.since ?? moment.now;
      return applied({ waiting: { kind: "publication", since } });
    }
    case "unresolved":
      return stop(applied(), "native-unresolved", answer);
    case "held":
      return stop(applied(), "native-held", answer);
    case "refused":
      return stop(applied({ isAttemptOpen: false }, "due"), "native-refused", answer);
    case "no-effect": {
      const details = publicationDetails(answer.details);
      return failAttempt(applied({}, "due"), position, answer.fact, moment, details);
    }
    case "done": {
      const result = { output: {}, version, change: null, acceptedAt: moment.now };
      return goOnFrom(applied({ isAttemptOpen: false, result }), position, process!, moment);
    }
  }
}
