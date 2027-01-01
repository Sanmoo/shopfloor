import { isDeepStrictEqual } from "node:util";
import type { Receipt } from "@factory/shared/receipts";
import type { ActivityRef, ToolAnswer, ToolCall } from "@factory/execution/api/types";
import type {
  AnswerRecords,
  ChangeRepository,
  CommentRepository,
  CycleRecords,
  Inspected,
  InspectionRequest,
  OwnPullRequestRepository,
  PreservationRequest,
  PublicationRepository,
  Ready,
  Receipts,
  RepositoryRecords,
} from "../../src/application/ports.ts";
import type { Cycle } from "../../src/domain/cycle.ts";
import type { Change, Outcome } from "../../src/domain/change.ts";
import type { Comment } from "../../src/domain/comment.ts";
import { isOwing } from "../../src/domain/episode.ts";
import type { OwnPullRequest } from "../../src/domain/own-pull-request.ts";
import {
  isGoingOn,
  isOwing as owesAnswer,
  type Publication,
  publicationId,
} from "../../src/domain/publication.ts";
import type { Repository } from "../../src/domain/repository.ts";
import { reach, type Writes } from "./writes.ts";

/** What was answered for good. */
export type AnswerState = {
  /** The commit of each Declaration, by the request, in the order that they were kept. */
  readonly declared: Map<string, string>;
  readonly ready: Map<string, Ready>;
  readonly inspected: Map<string, Inspected>;
  readonly preserved: Map<string, Outcome>;
  readonly told: Map<string, ToolAnswer>;
  /** By the command. */
  readonly receipts: Map<string, { readonly receipt: Receipt; readonly answer: { kind: string } }>;
};
const attemptIn = ({ unit, run, position, attempt }: ActivityRef) =>
  `${unit}/${run}/${position}/${attempt}`;

const inspectionIn = (request: InspectionRequest) => `${attemptIn(request)}/${request.delivery}`;
const preservationIn = (request: PreservationRequest) =>
  `${attemptIn(request)}/${request.cessation}`;
const callIn = (request: ToolCall) => `${attemptIn(request)}/${request.call}`;
function keepOnce<Answer>(answers: Map<string, Answer>, id: string, answer: Answer): void {
  if (answers.has(id)) throw new Error(`${id} is already answered`);
  answers.set(id, answer);
}

const obey = ({ receipts }: AnswerState, receipt: Receipt | undefined) =>
  receipt && keepOnce(receipts, receipt.id, { receipt, answer: { kind: "accepted" } });

export function receiptsInMemory({ receipts }: AnswerState, writes: Writes): Receipts {
  return {
    given<Answer>({ id, act, input }: Receipt) {
      reach(writes);
      const known = receipts.get(id);
      if (known === undefined) return undefined;
      const isSame = known.receipt.act === act && isDeepStrictEqual(known.receipt.input, input);
      return isSame ? (known.answer as Answer) : { kind: "conflict" };
    },
    keep(receipt, answer) {
      reach(writes);
      keepOnce(receipts, receipt.id, { receipt, answer });
      writes.done += 1;
    },
  };
}

/** `kept`: what a small database would have, by the unit. */
export function changesInMemory(
  kept: Map<string, Change>,
  answers: AnswerState,
  writes: Writes,
): Pick<ChangeRepository, "find" | "read" | "all" | "update" | "owing" | "looking"> {
  const { ready, inspected, preserved, told } = answers;
  const those = (isAsked: (change: Change) => boolean) => {
    reach(writes);
    return [...kept]
      .filter(([, change]) => isAsked(change))
      .map(([unit, change]) => ({ unit, change }));
  };
  const find = (unit: string) => {
    reach(writes);
    return kept.get(unit);
  };
  return {
    find,
    read: find,
    all: () => those(() => true).map((each) => ({ ...each, branch: each.change.branch })),
    update(unit, decide, answered) {
      reach(writes);
      const next = decide(kept.get(unit)!);
      if (answered && "receipt" in answered) obey(answers, answered.receipt);
      else if (answered && "ready" in answered)
        keepOnce(
          ready,
          `${attemptIn(answered.request)}/${answered.request.sandbox}`,
          answered.ready,
        );
      else if (answered && "inspected" in answered)
        keepOnce(inspected, inspectionIn(answered.request), answered.inspected);
      else if (answered && "outcome" in answered)
        keepOnce(preserved, preservationIn(answered.request), answered.outcome);
      else if (answered) keepOnce(told, callIn(answered.request), answered.told);
      kept.set(unit, next);
      writes.done += 1;
    },
    owing: () => those(isOwing),
    looking: () => those(({ looks }) => looks.length > 0),
  };
}

/** `kept`: by the id. */
export function publicationsInMemory(
  kept: Map<string, Publication>,
  answers: AnswerState,
  writes: Writes,
): Omit<PublicationRepository, "damaged"> {
  return {
    find(id) {
      reach(writes);
      return kept.get(id);
    },
    create(publication) {
      reach(writes);
      kept.set(publicationId(publication), publication);
      writes.done += 1;
    },
    update(id, decide, receipt) {
      reach(writes);
      obey(answers, receipt);
      kept.set(id, decide(kept.get(id)!));
      writes.done += 1;
    },
    ofUnit(unit) {
      reach(writes);
      return [...kept.values()].filter((each) => each.unit === unit);
    },
    readOfUnit(unit) {
      reach(writes);
      return [...kept.values()].filter((each) => each.unit === unit);
    },
    goingOn() {
      reach(writes);
      return [...kept].filter(([, each]) => isGoingOn(each) || owesAnswer(each)).map(([id]) => id);
    },
  };
}

/** `kept` and `changes`: by the unit. */
export function pullRequestsInMemory(
  kept: Map<string, OwnPullRequest>,
  changes: ReadonlyMap<string, Change>,
  answers: AnswerState,
  writes: Writes,
): Omit<OwnPullRequestRepository, "damaged"> {
  function find(unit: string) {
    reach(writes);
    return kept.get(unit);
  }
  return {
    find,
    read: find,
    save(unit, own, receipt) {
      reach(writes);
      obey(answers, receipt);
      kept.set(unit, own);
      writes.done += 1;
    },
    followed() {
      reach(writes);
      const all = [...kept].flatMap(([unit, { linked }]) => {
        const { repository, endedAt } = changes.get(unit)!;
        const isRead = linked && (linked.merge ? linked.merge.outcome === null : endedAt === null);
        return isRead ? [{ unit, node: linked.node, repository: repository.toLowerCase() }] : [];
      });
      return all.toSorted((one, other) => one.repository.localeCompare(other.repository));
    },
    unsettled() {
      reach(writes);
      return [...kept]
        .filter(([, { linked }]) => linked?.merge?.isTold === false)
        .map(([id]) => id);
    },
  };
}

/** `kept`, `pullRequests` and `changes`: by the unit. */
export function commentsInMemory(
  kept: Map<string, Comment>,
  pullRequests: ReadonlyMap<string, OwnPullRequest>,
  changes: ReadonlyMap<string, Change>,
  answers: AnswerState,
  writes: Writes,
): Omit<CommentRepository, "damaged"> {
  function find(unit: string) {
    reach(writes);
    return kept.get(unit);
  }
  return {
    find,
    read: find,
    save(unit, comment, receipt) {
      reach(writes);
      obey(answers, receipt);
      kept.set(unit, comment);
      writes.done += 1;
    },
    unsettled() {
      reach(writes);
      return [...pullRequests].flatMap(([unit, { linked }]) => {
        const comment = kept.get(unit);
        const isNew = comment?.rest === "without-outcome" && linked?.merge?.outcome;
        const isOpen = changes.get(unit)!.endedAt === null || comment?.rest === null || isNew;
        return linked && isOpen ? [unit] : [];
      });
    },
  };
}

export function cycleInMemory(kept: { cycle: Cycle }, writes: Writes): CycleRecords {
  return {
    find() {
      reach(writes);
      return kept.cycle;
    },
    save(cycle) {
      reach(writes);
      kept.cycle = cycle;
      writes.done += 1;
    },
  };
}

/** `kept`: by the number. */
export function repositoriesInMemory(
  kept: Map<number, Repository>,
  writes: Writes,
): RepositoryRecords {
  return {
    find(number) {
      reach(writes);
      return kept.get(number);
    },
    save(repository) {
      reach(writes);
      kept.set(repository.number, repository);
      writes.done += 1;
    },
    pending() {
      reach(writes);
      return [...kept.values()].filter(({ pending }) => pending).map(({ number }) => number);
    },
  };
}

export function answersInMemory(
  { declared, ready, inspected, preserved, told }: AnswerState,
  writes: Writes,
): AnswerRecords {
  const keyOf = (request: Parameters<AnswerRecords["declaredIn"]>[0]) =>
    `${attemptIn(request)}/${request.request}`;
  return {
    declaredIn(request) {
      reach(writes);
      return declared.get(keyOf(request));
    },
    keepDeclared(request, commit) {
      reach(writes);
      if (declared.has(keyOf(request))) throw new Error(`${keyOf(request)} is already answered`);
      declared.set(keyOf(request), commit);
      writes.done += 1;
    },
    lastDeclaredIn({ attempt, ...occurrence }) {
      reach(writes);
      for (let each = attempt; each > 0; each -= 1) {
        const id = `${attemptIn({ ...occurrence, attempt: each })}/`;
        const last = [...declared].findLast(([key]) => key.startsWith(id));
        if (last) return last[1];
      }
      return undefined;
    },
    readyIn(request) {
      reach(writes);
      return ready.get(`${attemptIn(request)}/${request.sandbox}`);
    },
    inspectedIn(request) {
      reach(writes);
      return inspected.get(inspectionIn(request));
    },
    preservedIn(request) {
      reach(writes);
      return preserved.get(preservationIn(request));
    },
    toldIn(request) {
      reach(writes);
      return told.get(callIn(request));
    },
  };
}
