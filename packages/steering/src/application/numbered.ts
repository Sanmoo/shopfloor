import { mostComments } from "../domain/ticket/entry.ts";
import { type Content, isFull, type JudgedComment } from "../domain/ticket/request.ts";
import type { Refusal } from "../domain/trouble.ts";
import type { NoIssue, Tracker } from "./ports.ts";
import { judge, teamOf } from "./team.ts";

/**
 * Of one item, the opener included: so many of the ones that GitHub relates to the repository, and so many of the others. The largest
 * item fits in the questions of one activity.
 */
const mostPeople = 30;
/** Nobody gets one of these by opening an issue or commenting. They do not say who may write, only who is worth asking about first. */
const related = ["MEMBER", "COLLABORATOR"];

/** Every question goes through `ask`, one after the other. */
type Asking = {
  readonly tracker: Tracker;
  readonly ask: <T>(question: () => Promise<T>) => Promise<T | Refusal>;
  readonly signal: AbortSignal;
};
/** `node` and `repository`: the identity of the source. */
type Place = { readonly node: string; readonly repository: number; readonly number: number };

async function readPage(
  { tracker, ask, signal }: Asking,
  { node, repository, number }: Place,
  before: string | null,
) {
  const page = await ask(() => tracker.readNumbered({ node, number, before, signal }));
  if (page.kind === "missing")
    return await ask(() => tracker.readAbsence({ name: page.name, number, signal }));
  // Whatever the way that led there: nothing of another repository goes on.
  const isElsewhere = page.kind === "read" && page.repository !== repository;
  return isElsewhere ? ({ kind: "outside-source" } as const) : page;
}

type Page = Extract<Awaited<ReturnType<typeof readPage>>, { kind: "read" }>;

/** From the newest one back, while they fit. `unread`: how many older ones were left. */
async function readComments(
  asking: Asking,
  place: Place,
  { first, isOfTeam }: { readonly first: Page; readonly isOfTeam: ReturnType<typeof teamOf> },
) {
  const comments: JudgedComment[] = [];
  let page = first;
  for (;;) {
    // The authors of the newest ones are the first to be asked about.
    const judged = await judge(page.comments.toReversed(), isOfTeam);
    if ("kind" in judged) return judged;
    comments.push(...judged);
    if (page.before === null) return { kind: "read", comments, unread: 0 } as const;
    if (comments.length >= mostComments || isFull(comments))
      return { kind: "read", comments, unread: first.total - comments.length } as const;
    const older = await readPage(asking, place, page.before);
    if (older.kind !== "read") return older;
    page = older;
  }
}

/** An issue of the source, as an agent reads it. */
export async function readWhole(
  asking: Asking,
  place: Place,
): Promise<{ readonly kind: "read"; readonly content: Content } | NoIssue | Refusal> {
  const { tracker, ask, signal } = asking;
  const first = await readPage(asking, place, null);
  if (first.kind !== "read") return first;
  const { name, number, title, state, url, body, opener, sentAt: readAt } = first;
  const unknown = new Set<string>();
  function limitedTeam() {
    let people = 0;
    async function readAccess(request: Parameters<Tracker["readAccess"]>[0]) {
      people += 1;
      if (people <= mostPeople) return await ask(() => tracker.readAccess(request));
      unknown.add(request.login);
      return { kind: "read", mayWrite: false } as const;
    }
    return teamOf({ readAccess }, { name, purpose: "agent-read", signal });
  }
  const [ofRelated, ofOthers] = [limitedTeam(), limitedTeam()];
  const isOfTeam: ReturnType<typeof teamOf> = (person) =>
    (related.includes(person.association) ? ofRelated : ofOthers)(person);
  const isOpenedByTeam = await isOfTeam(opener);
  if (typeof isOpenedByTeam !== "boolean") return isOpenedByTeam;
  const read = await readComments(asking, place, { first, isOfTeam });
  if (read.kind !== "read") return read;
  const { comments, unread } = read;
  const unchecked = comments.filter(({ author }) => unknown.has(author)).length;
  const outsider = isOpenedByTeam ? null : opener.author;
  const reference = `${name}#${number}`;
  const page = { reference, title, state, url, readAt, outsider, body };
  return { kind: "read", content: { ...page, comments, unread, unchecked } };
}
