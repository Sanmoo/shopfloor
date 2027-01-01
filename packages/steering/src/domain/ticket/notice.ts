import type { NoticeFacts } from "../texts/notice.ts";

/** Something of the open unit that the team has to know, for as long as it lasts. */
export type About = {
  /** The same one, whatever is known of it. At most one notice is open for each. */
  readonly key: string;
  /** The stop where it was found. null: in none. */
  readonly stop: string | null;
  /** It is of this run, and is over with it. null: of the whole Work. */
  readonly run: string | null;
  readonly facts: NoticeFacts;
};

export type Notice = {
  /** Also of its effect: it goes in the marker. */
  readonly id: string;
  /** 1, of `a1`. null: no command mentions it. */
  readonly number: number | null;
  readonly openedAt: string;
  /** The identity of its comment. null: no reading showed it yet. */
  readonly comment: number | null;
  /** The one that it takes the place of, as the team reads it. null: none that the team may have read. */
  readonly replaces: string | null;
  readonly about: About;
};

/** `by`: the number of the one that took its place, if it has one. */
export type Closed = {
  readonly number: number;
  readonly how: "resolved" | "replaced" | "run-over" | "work-over";
  readonly by: number | null;
};

export type Notices = {
  /** The number of the newest one, in the whole life of the ticket. */
  readonly last: number;
  /** All of them are of the unit that the ticket has open. */
  readonly open: readonly Notice[];
  /** The ones that a command may still mention. None of them opens again. */
  readonly closed: readonly Closed[];
};
export const noNotices: Notices = { last: 0, open: [], closed: [] };

export const closedAs = ({ number }: Notice, how: Closed["how"], by: number | null = null) =>
  number === null ? [] : [{ number, how, by }];

/** The unit ended, and everything that they say with it. */
export const allOver = ({ last, open, closed }: Notices): Notices => ({
  last,
  open: [],
  closed: [...closed, ...open.flatMap((notice) => closedAs(notice, "work-over"))],
});
