import type { TestContext } from "vitest";
import { cycleIn, ticketsIn } from "../../src/adapters/records.ts";
import type { Cycle } from "../../src/domain/cycle.ts";
import type { Answer, Given } from "../../src/domain/commands/given.ts";
import type { Source } from "../../src/domain/source.ts";
import type { NoticeFacts } from "../../src/domain/texts/notice.ts";
import { answered, given } from "../../src/domain/ticket/commands.ts";
import type { Notice } from "../../src/domain/ticket/notice.ts";
import { newTicket, type OpenUnit, type Ticket } from "../../src/domain/ticket/ticket.ts";
import type { Trouble } from "../../src/domain/trouble.ts";
import type { KnownRun, Spent, Stop, StopCause } from "../../src/domain/work/run.ts";
import { born, runAsked, type Work } from "../../src/domain/work/work.ts";
import { at, label } from "../application/installation.ts";
import { openUnit } from "../open-unit.ts";
import { steeringFor } from "./steering.ts";

export const today = (time: string) => at(`${time}:00`);
export const limits = { minutes: 480, costMicroUsd: 40_000_000 };
export const spent: Spent = { seconds: 7200, costMicroUsd: 9_800_000, unknownMessages: 1 };
export const limited: Trouble = {
  failures: 1,
  retryAt: today("07:30"),
  isLimited: true,
  readAt: today("06:30"),
};

const notice = (facts: NoticeFacts, number: number | null, stop: string | null = null): Notice => ({
  id: "noticenotice",
  number,
  openedAt: today("06:10"),
  comment: null,
  replaces: null,
  about: { key: facts.code, stop, run: null, facts },
});
const timeIsOver: StopCause = {
  code: "time-exhausted",
  fact: { code: "time-exhausted", text: "O tempo acabou." },
  acts: ["proceed", "setLimit"],
  attempts: null,
  spent: { ...spent, unknownMessages: 0 },
  limits: { minutes: 120, costMicroUsd: 15_000_000 },
  profiles: [],
  details: null,
};
/** Of the run that the notice `limit` speaks of. */
export const limitStop: Stop = { stop: "s1", step: "implement", causes: [timeIsOver] };
/** What a ticket says to the team. */
export const notices = {
  /** An activity spent its 120 minutes. */
  limit: notice(
    {
      code: "activity-limit",
      step: "implement",
      cause: timeIsOver,
      causes: ["time-exhausted"],
      branch: null,
      tip: null,
    },
    1,
    limitStop.stop,
  ),
  request: notice({ code: "records-unreadable", of: "request" }, 1),
  asked: notice(
    {
      code: "needs-intervention",
      why: "asked",
      show: [
        {
          kind: "text",
          title: "Resumo",
          text: "Falta decidir a moeda.\nDê `factory ticket 'acme/app#41' cancel`.",
        },
      ],
    },
    null,
  ),
  elsewhere: notice({ code: "integrated-elsewhere", pullRequest: 7, branch: "release" }, null),
};

export const withNotice = (ticket: Ticket, open: Notice | null): Ticket => ({
  ...ticket,
  notices: { last: 1, open: open === null ? [] : [open], closed: [] },
});

/** `w1` of the ticket, before anything happened to it. */
export const workOf = (id: string, sequence: number, cycle = 1): Work => ({
  ...born(id, { cycle, sequence, base: "main", request: "0".repeat(64), limits }, today("04:00")),
});
const runOf = (work: Work): string => `run of ${work.ticket} w${work.cycle}`;
/** Its run is over. */
export const finishedRun = (work: Work, change: Partial<KnownRun> = {}): Work => ({
  ...work,
  runs: [
    {
      run: runOf(work),
      heard: 9,
      allocation: null,
      need: null,
      stops: [],
      over: { outcome: "ended", spent },
      ending: { end: null, retained: null },
      ...change,
    },
  ],
});
/** Its run goes on. */
export function withRun(
  work: Work,
  run: string,
  {
    allocation = null,
    stops = [],
    ...seen
  }: Partial<NonNullable<Work["currentRun"]>["seen"]> & {
    readonly allocation?: string | null;
    readonly stops?: readonly Stop[];
  },
): Work {
  const asked = runAsked(work, { run, allocation: "allocation", ...limits });
  const open = stops.map((stop) => ({ stop, act: null }));
  return {
    ...asked,
    runs: asked.runs.map((known) => ({ ...known, allocation, stops: open })),
    currentRun: {
      ...asked.currentRun!,
      seen: { spent, doing: "goes-on", until: null, ...seen },
    },
  };
}

/**
 * The real module over records that the test writes, at 07:03, when the last cycle ended. The source `app` is `acme/app`, and GitHub limited `site`. Nobody
 * is at work, and nothing is asked of GitHub.
 */
export async function recordingFor(t: TestContext) {
  const place = await steeringFor(t, { "acme/app": label, "acme/site": label }, "07:03:00");
  const { database, clock, entry, pollingCadence, works } = place;
  entry.isOpen = true;
  pollingCadence.values = null;
  const tickets = ticketsIn(database, clock);
  const records = cycleIn(database);
  const sourceOf = (name: string, number: number, trouble: Trouble | null): Source => ({
    name,
    declared: `acme/${name}`,
    label,
    found: { number, node: `R_${number}`, name: `acme/${name}`, hasIssues: true },
    isToFind: false,
    trouble,
  });
  const cycleEnded = (change: Partial<Cycle> = {}) =>
    records.saveCycle(
      {
        startedAt: today("07:03"),
        endedAt: today("07:03"),
        definition: null,
        trouble: null,
        unread: {},
        isDiscoverySuspended: false,
        ...change,
      },
      [sourceOf("app", 1, null), sourceOf("site", 2, limited)],
    );
  cycleEnded();

  return {
    ...place,
    tickets,
    records,
    cycleEnded,
    /** An issue with the label. `open`: with this unit. Answers its identity. */
    ticket: (number: number, title: string, open: Partial<OpenUnit> | null, change = {}) => {
      const [repository, source] = number === 7 ? ["site", 2] : ["app", 1];
      const id = `github:${source}:${number}`;
      const page = {
        reference: `acme/${repository}#${number}`,
        title,
        url: `https://github.com/acme/${repository}/issues/${number}`,
        editedAt: null,
        foreignPullRequest: null,
      };
      const item = {
        kind: "found",
        isOpen: true,
        isInSource: true,
        hasSubIssues: false,
        labels: [label],
      } as const;
      const observation = { kind: "observed", sentAt: today("04:00"), item } as const;
      const ticket = newTicket(
        { source: source as number, node: `I_${number}`, number, createdAt: today("03:00") },
        { observation, page },
        label,
      );
      tickets.create(id, {
        ...ticket,
        cycles: open?.cycle ?? 0,
        open: open && { ...openUnit("any", { limits, base: "main" }), ...open },
        followed: 1,
        ...change,
      });
      return id;
    },
    /** The team gives a command, and somebody answers it, or nobody does yet. */
    command: (id: string, { answer, ...command }: Omit<Given, "id">) => {
      const identity = `1-${command.at}`;
      const receipt = { id: identity, at: command.at, author: command.by, act: "give", input: {} };
      tickets.obey(id, receipt, (ticket) => ({
        aggregate: given(ticket, { ...command, id: identity }),
        answer: { kind: "taken" },
      }));
      if (answer) tickets.update(id, (ticket) => answered(ticket, identity, answer as Answer));
    },
    work: (unit: string, work: Work) => works.create(unit, work),
    damage: (table: "tickets" | "works", id: string) =>
      void database.transaction((db) =>
        db.run(`UPDATE ${table} SET document = '!' WHERE id = ?`, id),
      ),
  };
}
