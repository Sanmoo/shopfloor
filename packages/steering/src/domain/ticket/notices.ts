import type { Reply } from "../commands/given.ts";
import { noticeSaid, type Place } from "../texts/notice.ts";
import { inOneLine } from "../texts/parts.ts";
import { closedNotice, unknownNotice } from "../texts/notice-reply.ts";
import { effectOf, owing } from "./effects.ts";
import { type About, closedAs, type Notice } from "./notice.ts";
import { placeIn, type Ticket } from "./ticket.ts";

export type Mentioned = {
  readonly kind: "open";
  readonly number: number;
  readonly since: string;
  readonly about: About;
  readonly acts: readonly string[];
};

/** What the ticket already says is what there is to say. */
export const isToldOf = ({ notices }: Ticket, all: readonly About[]): boolean =>
  JSON.stringify(notices.open.map(({ about }) => about)) === JSON.stringify(all);

/** As the team reads them, the oldest first. `lines`: what to do. `quoted`: what others wrote, as it came. `acts` and `forms`: also when the Work takes none now. */
export const shownIn = (ticket: Ticket) =>
  ticket.notices.open
    .toSorted((one, other) => one.openedAt.localeCompare(other.openedAt))
    .map(({ number, comment, openedAt, about }) => {
      const place = { ...placeIn(ticket), number: number ?? 0 };
      const said = noticeSaid(about.facts, place);
      const { title, who, acts, forms, what, exits: lines, outside, agent } = said;
      const url = comment === null ? null : `${ticket.page.url}#issuecomment-${comment}`;
      const quoted = [
        ...(outside ? [outside] : []),
        ...agent.map(({ title: of, text }) => ({
          from: `O que o agente escreveu em «${inOneLine(of)}»`,
          text,
        })),
      ];
      const { code } = about.facts;
      return { number, url, code, title, who, openedAt, acts, forms, what, lines, quoted };
    });
export type ShownNotice = ReturnType<typeof shownIn>[number];

/** The one that a command mentions, and the lines that it takes. Without one that is open, what to answer. */
export function mentionedIn(ticket: Ticket, number: number): Mentioned | Reply {
  const { open, closed } = ticket.notices;
  const notice = open.find((each) => each.number === number);
  if (notice) {
    const { acts } = noticeSaid(notice.about.facts, { ...placeIn(ticket), number });
    return { kind: "open", number, since: notice.openedAt, about: notice.about, acts };
  }
  const over = closed.find((each) => each.number === number);
  if (over === undefined) return unknownNotice(number, shownIn(ticket));
  const isOpen = open.some((each) => each.number === over.by);
  return closedNotice(over, isOpen ? over.by : null);
}

/** Whether the team may have read it. */
export const mayBeRead = (ticket: Ticket, { id }: Notice): boolean =>
  effectOf(ticket, id)?.sending !== null;

const takesCommand = ({ facts }: About, place: Omit<Place, "number">): boolean =>
  noticeSaid(facts, { ...place, number: 0 }).acts.length > 0;

/**
 * Says all that there is to say of the open unit, and nothing else. A notice that says the same thing stays, with the facts of now. One that says
 * another thing of the same is another notice, which takes its place. `isOver`: whether a run is.
 */
export function told(
  ticket: Ticket,
  all: readonly About[],
  tools: {
    readonly isOver: (run: string) => boolean;
    readonly draw: () => string;
    readonly now: string;
  },
): Ticket {
  const { last, open, closed } = ticket.notices;
  const place = placeIn(ticket);
  const isSame = ({ number, about }: Notice, other: About) =>
    about.key === other.key &&
    about.facts.code === other.facts.code &&
    (number !== null) === takesCommand(other, place);
  const gone = open.filter((notice) => !all.some((about) => isSame(notice, about)));
  const fresh = all.filter((about) => !open.some((notice) => isSame(notice, about)));
  const owed = owing(
    ticket,
    fresh.map(() => ({ type: "notice" }) as const),
    tools,
  );

  let number = last;
  const opened = fresh.map((about, index) => {
    const before = gone.find(
      (each) =>
        each.about.key === about.key ||
        (each.about.stop !== null && each.about.stop === about.stop),
    );
    const name = before?.number ? `\`a${before.number}\`` : "anterior";
    const notice: Notice = {
      id: owed.effects[ticket.effects.length + index]!.id,
      number: takesCommand(about, place) ? (number += 1) : null,
      openedAt: tools.now,
      comment: null,
      replaces: before && mayBeRead(ticket, before) ? name : null,
      about,
    };
    return { notice, before };
  });
  const left = gone.flatMap((notice) => {
    const by = opened.find(({ before }) => before === notice);
    if (by) return closedAs(notice, "replaced", by.notice.number);
    const { run } = notice.about;
    return closedAs(notice, run !== null && tools.isOver(run) ? "run-over" : "resolved");
  });
  const kept = open.filter((notice) => !gone.includes(notice));
  return {
    ...owed,
    notices: {
      last: number,
      open: all.map((about) => {
        const known = kept.find((notice) => notice.about.key === about.key);
        return known
          ? { ...known, about }
          : opened.find(({ notice }) => notice.about === about)!.notice;
      }),
      closed: [...closed, ...left],
    },
  };
}
