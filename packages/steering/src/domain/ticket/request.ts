import { showInstant } from "@factory/shared/display-time";
import { charactersOf } from "../texts/parts.ts";
import type { Comment } from "./publication.ts";

/** A comment, with who wrote it. */
export type WrittenComment = Comment & {
  readonly author: string;
  /** And not a program. */
  readonly isPerson: boolean;
  /** What GitHub says that the author is to the repository. It does not say who may write there, except of the `OWNER`. */
  readonly association: string;
  /** When it was last edited, or written. */
  readonly updatedAt: string;
};
/** `isOfTeam`: the author may write in the repository. Only they say what the Factory has to do. */
export type JudgedComment = WrittenComment & { readonly isOfTeam: boolean };

/** What the ticket had at one instant. */
export type Content = {
  readonly reference: string;
  readonly title: string;
  readonly url: string;
  readonly readAt: string;
  readonly body: string;
  /** In any order. Also the ones that are not of the team. */
  readonly comments: readonly JudgedComment[];
};

export type Captured = {
  /** All that the agent will read of the ticket. It is in English, as everything that the Factory says to an agent. */
  readonly text: string;
  /** In characters. */
  readonly length: number;
  /** What did not fit. `body` and `newestComment`: how long each was, or null when it is whole. `comments`: how many were left out. */
  readonly cuts: {
    readonly body: number | null;
    readonly newestComment: number | null;
    readonly comments: number;
  };
};

/** In characters. */
const mostOfBody = 64_000;
const mostOfComments = 128_000;

/** A command of the team to the Factory is no part of what it asks for. */
const isAdmissible = ({ isOfTeam, body }: JudgedComment): boolean =>
  isOfTeam && !/^\/factory(?:[ \t\r\n]|$)/.test(body);

/** `length`: of the whole text, or null when all of it is there. */
function cutTo(
  text: string,
  most: number,
): { readonly text: string; readonly length: number | null } {
  const characters = charactersOf(text);
  const { length } = characters;
  if (length <= most) return { text, length: null };
  const note = `[cut: only the first ${most} of ${length} characters]`;
  return { text: `${characters.slice(0, most).join("")}\n\n${note}`, length };
}

/** From the newest one back, while they fit. The newest one always goes. */
function newestOf(comments: readonly JudgedComment[]): readonly JudgedComment[] {
  let left = mostOfComments;
  const newestFirst = comments.toSorted((one, other) => other.id - one.id);
  const firstOut = newestFirst.findIndex(({ body }, index) => {
    left -= charactersOf(body).length;
    return left < 0 && index > 0;
  });
  return newestFirst.slice(0, firstOut === -1 ? undefined : firstOut).toReversed();
}

/** The first version of what the Work implements. What is written in the ticket afterwards does not change it. */
export function capture({ reference, title, url, readAt, body, comments }: Content): Captured {
  const admissible = comments.filter(isAdmissible);
  const kept = newestOf(admissible);
  const omitted = admissible.length - kept.length;
  const description = cutTo(body, mostOfBody);
  const shown = kept.map((comment) => ({ ...comment, ...cutTo(comment.body, mostOfComments) }));
  const count = omitted
    ? `${kept.length} of ${admissible.length}; the oldest ${omitted} were left out by size`
    : kept.length;
  const text = [
    `# ${reference}: ${title}
State: open
URL: ${url}
Read at: ${showInstant(readAt, "UTC")}
Request version: R1`,
    ...(body ? [`## Description\n${description.text}`] : []),
    ...(shown.length > 0 ? [`## Comments (${count})`] : []),
    ...shown.map(
      ({ author, createdAt, text: said }) =>
        `### ${author}, ${showInstant(createdAt, "UTC")}\n${said}`,
    ),
  ].join("\n\n");
  return {
    text,
    length: charactersOf(text).length,
    cuts: {
      body: description.length,
      newestComment: shown.at(-1)?.length ?? null,
      comments: omitted,
    },
  };
}
