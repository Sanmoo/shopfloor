import { sampleStop } from "@factory/execution/api-test/run-events";
import { expect, test } from "vitest";
import type { NoticeCode } from "../../src/domain/texts/notice.ts";
import { attempted, refused } from "../../src/domain/ticket/effect.ts";
import {
  bodyOf,
  effectOf,
  holds,
  withEffect,
  withoutEffect,
} from "../../src/domain/ticket/effects.ts";
import type { About } from "../../src/domain/ticket/notice.ts";
import { isToldOf, told } from "../../src/domain/ticket/notices.ts";
import { type Ticket, unitEnded } from "../../src/domain/ticket/ticket.ts";
import { limited } from "../../src/domain/work/due.ts";
import type { Findings } from "../../src/domain/work/evaluation.ts";
import { runEnded, stopOpened } from "../../src/domain/work/events.ts";
import { noticesOf } from "../../src/domain/work/notices.ts";
import { mergeSeen } from "../../src/domain/work/outcome.ts";
import type { Stop, StopCode } from "../../src/domain/work/run.ts";
import { failing } from "../../src/domain/work/start.ts";
import { runAsked, runOver, type Work } from "../../src/domain/work/work.ts";
import { asked, newWork, nothingFound, over, published, spent } from "../runs.ts";
import { openTicket } from "../open-unit.ts";

const now = "2026-12-26T10:00:00.000Z";
const fresh = newWork("github:1:7");
const running = runAsked(fresh, asked("r1"));
const stoppedBy = (...stops: readonly Stop[]): Work =>
  stops.reduce(
    (work, stop, index) => stopOpened(work, { run: "r1", number: index + 1 }, stop),
    running,
  );
/** The same stop, with the causes of these ones, and maybe another fact in the first one. */
function stopWith(codes: readonly [StopCode, ...StopCode[]], because?: string): Stop {
  const { causes, ...stop } = sampleStop(codes[0]);
  const others = codes.slice(1).flatMap((code) => sampleStop(code).causes);
  const fact = { code: because ?? causes[0]!.fact.code, text: "one" };
  return { ...stop, causes: [{ ...causes[0]!, fact }, ...others] };
}
const look = (
  work: Work,
  found: Findings = nothingFound,
  before: readonly About[] = [],
  at = now,
) => noticesOf(work, found, before, at);
const codesOf = (all: readonly About[]) => all.map(({ facts }) => facts.code);
const risk = {
  episode: "e1",
  cause: { code: "sandbox-silent", text: "o ambiente não responde" },
  safePoint: null,
  atRisk: [],
  dataMissing: true,
};
const atRisk = { ...nothingFound, risks: [risk] };

const ofCause = {
  "attempts-exhausted": "attempts-exhausted",
  failed: "activity-failed",
  "output-invalid": "activity-failed",
  "preparation-blocked": "environment-failed",
  "process-unreadable": "records-unreadable",
  "queue-exhausted": "profiles-exhausted",
  "access-blocked": "access-blocked",
  "time-exhausted": "activity-limit",
  "cost-exhausted": "activity-limit",
  // The Work says it.
  "reserve-exhausted": "work-limit",
  "not-preserved": "progress-at-risk",
  "native-held": "publish-blocked",
  "native-refused": "publish-blocked",
  "native-unresolved": "publish-uncertain",
  "internal-failure": "internal-failure",
  "condition-without-value": "process-stuck",
} satisfies Record<StopCode, NoticeCode>;
test.for(Object.entries(ofCause))("a run that stops by %s tells %s", ([cause, code]) => {
  const all = look(stoppedBy(sampleStop(cause as StopCode)), published);
  expect(codesOf(all)).toEqual([code]);
});

const withoutNotice = [
  "not-authorized",
  "authorization-inconclusive",
  "operating-condition",
  "superseded",
  "unit-ended",
];
type Row = readonly [string, readonly [StopCode, ...StopCode[]], string, readonly NoticeCode[]];
const preparation = (because: string, ...codes: readonly NoticeCode[]): Row => [
  because,
  ["preparation-blocked"],
  because,
  codes,
];
test.for<Row>([
  preparation("definition-unreadable", "records-unreadable"),
  preparation("declaration-missing", "environment-failed"),
  preparation("declaration-invalid", "environment-failed"),
  preparation("no-access", "checkout-blocked"),
  preparation("unit-ended"),
  ...withoutNotice.flatMap((because): readonly Row[] => [
    [`held, ${because}`, ["native-held"], because, []],
    [`refused, ${because}`, ["native-refused"], because, []],
  ]),
  [
    "the queue of models is not the first cause",
    ["attempts-exhausted", "queue-exhausted"],
    "one",
    ["profiles-exhausted"],
  ],
  ["time and cost", ["time-exhausted", "cost-exhausted"], "one", ["activity-limit"]],
  ["the first of two others", ["internal-failure", "failed"], "one", ["internal-failure"]],
  [
    "the first one that tells something",
    ["native-held", "failed"],
    "superseded",
    ["activity-failed"],
  ],
])("one notice for each stop: %s", ([, codes, because, expected]) => {
  expect(codesOf(look(stoppedBy(stopWith(codes, because))))).toEqual(expected);
});

test("the same work at risk is told once, by whoever says it, and also after the run", () => {
  const { stop } = sampleStop("not-preserved");
  const known = {
    key: "episode e1",
    run: null,
    facts: { code: "progress-at-risk", episode: "e1" },
  };
  // Execution did not hear of the episode, and Engineering has one.
  const unheard = sampleStop("not-preserved");
  const [cause] = unheard.causes;
  const details = { kind: "risk", risk: { ...risk, episode: null } } as const;
  const defect = { ...unheard, causes: [{ ...cause!, details }] };
  expect(look(stoppedBy(defect))).toMatchObject([
    { key: `stop ${stop}`, stop, run: "r1", facts: { episode: null } },
  ]);
  expect(look(stoppedBy(defect), atRisk)).toMatchObject([{ ...known, stop }]);
  // It is the same one that keeps the next sandbox from being prepared.
  const blocked = stopWith(["preparation-blocked"], "no-access");
  expect(look(stoppedBy(defect, blocked), atRisk)).toMatchObject([{ ...known, stop }]);
  expect(look(stoppedBy(blocked), atRisk)).toMatchObject([{ ...known, stop: blocked.stop }]);
  // What Engineering says is newer than the stop. Without an answer, what the stop says stays.
  const heard = { ...unheard, causes: [{ ...cause!, details: { kind: "risk", risk } as const }] };
  const newer = { ...atRisk, risks: [{ ...risk, safePoint: "3".repeat(40) }] };
  expect(look(stoppedBy(heard), newer)).toMatchObject([
    { ...known, facts: { risk: { safePoint: "3".repeat(40) } } },
  ]);
  expect(look(stoppedBy(heard))).toMatchObject([
    { ...known, facts: { risk: { safePoint: null } } },
  ]);

  // While the run goes on, and nothing stopped it, its agent may still save everything.
  expect(look(running, atRisk)).toEqual([]);
  expect(look(runOver(running, "r1", over), atRisk)).toMatchObject([{ ...known, stop: null }]);
});

const all = { seconds: 240 * 60, costMicroUsd: 1, unknownMessages: 0 };
const withoutBalance = runOver(running, "r1", { outcome: "ended", spent: all });
test("another limit resumes nothing that stopped because of the last one, and the ticket goes on saying the one that was reached", () => {
  const reached = look(withoutBalance);
  expect(reached).toMatchObject([{ facts: { code: "work-limit", limits: { minutes: 240 } } }]);
  const more = { minutes: 300, costMicroUsd: 30_000_000 };
  const raised = limited(withoutBalance, more);
  expect(look(raised, nothingFound, reached)).toEqual(reached);
  // With a run that stopped, Execution goes on saying the same.
  const stopped = limited(stoppedBy(sampleStop("reserve-exhausted")), more);
  expect(look(stopped, nothingFound, reached)).toEqual(reached);
  // Another one that is not enough either is the one that counts.
  const less = limited(withoutBalance, { minutes: 240, costMicroUsd: 1 });
  expect(look(less, nothingFound, reached)).toMatchObject([
    { facts: { limits: { minutes: 240, costMicroUsd: 1 } } },
  ]);
  // Nothing had stopped yet.
  expect(look(raised)).toEqual([]);
  // There is nothing to begin any more.
  expect(look({ ...raised, isAttended: true }, nothingFound, reached)).toEqual([]);
  expect(look(runAsked(raised, asked("r2")), nothingFound, reached)).toEqual([]);
});

test.for([
  ["unchanged", "needsIntervention", nothingFound],
  ["unchanged", "complete", { ...published, change: { ...published.change!, versions: [] } }],
  ["asked", "needsIntervention", published],
  ["unpublished", "complete", published],
] as const)("nothing else happens, and nobody knows: %s", ([why, outcome, found]) => {
  const show = [{ kind: "alerts", alerts: ["O teste de carga não rodou."] }] as const;
  const end = { outcome, show };
  const head = { run: "r1", number: 1 };
  const concluded = runEnded(running, head, { outcome: "concluded", spent }, { end });
  expect(look(concluded, found)).toEqual([]);
  expect(look({ ...concluded, silentSince: now }, found)).toMatchObject([
    { facts: { code: "needs-intervention", why, show } },
  ]);
});

test("without the file with the request, nothing begins until somebody looks", () => {
  const lost = { ...fresh, requestLostSince: now };
  expect(look(lost)).toMatchObject([
    { run: null, facts: { code: "records-unreadable", of: "request" } },
  ]);
});

const at29 = "2026-12-26T10:29:59.999Z";
const at30 = "2026-12-26T10:30:00.000Z";
const closing = { code: "ticket-closed", text: "one" };
const undetermined = { ...published, undetermined: { pullRequest: 57, since: now } };
const closed = { ...fresh, closing };
const unread = failing(closed, "integration", { kind: "inconclusive" }, now);
test.for<[string, Work, Findings, NoticeCode]>([
  [
    "its own pull request, merged nobody knows where",
    mergeSeen(fresh, "undetermined", now),
    undetermined,
    "integration-undetermined",
  ],
  [
    "the one of another Work, with the ticket closed",
    closed,
    undetermined,
    "integration-undetermined",
  ],
  ["one that nobody can read, with the ticket closed", unread, published, "integration-unread"],
])("half an hour without knowing where a merge went: %s", ([, work, found, code]) => {
  expect(look(work, found, [], at29)).toEqual([]);
  expect(codesOf(look(work, found, [], at30))).toEqual([code]);
});

test("a merge that holds nothing says nothing, and one into another branch says so at once", () => {
  expect(look(fresh, undetermined, [], at30)).toEqual([]);
  expect(look(closed, published, [], at30)).toEqual([]);
  expect(look(failing(closed, "slot", undefined, now), published, [], at30)).toEqual([]);
  const elsewhere = mergeSeen(fresh, { pullRequest: 7, branch: "release/2.x" }, now);
  expect(look(elsewhere)).toMatchObject([
    { facts: { code: "integrated-elsewhere", pullRequest: 7, branch: "release/2.x" } },
  ]);
});

let drawn = 0;
const tell = (ticket: Ticket, about: readonly About[], runsOver: readonly string[] = []) =>
  told(ticket, about, {
    isOver: (run) => runsOver.includes(run),
    draw: () => `marker${String((drawn += 1)).padStart(6, "0")}`,
    now,
  });
const aboutOf = (...codes: readonly [StopCode, ...StopCode[]]) => look(stoppedBy(stopWith(codes)));
/** GitHub has the comment of each one. */
const sent = (ticket: Ticket) =>
  ticket.effects.reduce((next, { id }) => withoutEffect(next, id), ticket);
const firstLineOf = (ticket: Ticket, index = 0) =>
  bodyOf(ticket, ticket.effects[index]!)!.split("\n")[1];

test("the same thing is told once, whatever more is known of it", () => {
  const ticket = openTicket();
  const all = aboutOf("internal-failure");
  const first = tell(ticket, all);
  expect([isToldOf(ticket, all), isToldOf(first, all)]).toEqual([false, true]);
  expect(first).toMatchObject({
    notices: { last: 1, open: [{ number: 1, openedAt: now, replaces: null }], closed: [] },
    effects: [{ intention: { type: "notice" } }],
  });
  const { stop, ...others } = all[0]!;
  const facts = { ...others.facts, step: "review" } as About["facts"];
  const next = tell(first, [{ ...others, stop, facts }]);
  expect(next.effects).toEqual(first.effects);
  expect(next.notices.open).toEqual([
    { ...first.notices.open[0]!, about: { ...others, stop, facts } },
  ]);
  expect(bodyOf(next, next.effects[0]!)).toContain("conduzir a atividade `review`");
});

test("what is over goes away, and the same again is another notice", () => {
  const all = aboutOf("failed");
  const first = tell(openTicket(), all);
  const [effect] = first.effects;
  expect(holds(first, effect!)).toBe(true);
  const gone = tell(first, []);
  expect(gone.notices).toEqual({
    last: 1,
    open: [],
    closed: [{ number: 1, how: "resolved", by: null }],
  });
  // If it did not leave yet, it never does.
  expect(holds(gone, effect!)).toBe(false);
  expect(tell(gone, all).notices.open).toMatchObject([{ number: 2, replaces: null }]);
});

test("the end of a run closes only what is of it", () => {
  const ofRun = aboutOf("failed");
  const ofWork = look({ ...fresh, requestLostSince: now });
  const both = tell(openTicket(), [...ofRun, ...ofWork]);
  const next = tell(both, ofWork, ["r1"]);
  expect(next.notices).toMatchObject({
    open: [{ number: 2 }],
    closed: [{ number: 1, how: "run-over", by: null }],
  });
});

test("another notice of the same stop takes the place of the one before, and says which, if somebody may have read it", () => {
  const first = tell(openTicket(), aboutOf("attempts-exhausted"));
  const both = aboutOf("attempts-exhausted", "queue-exhausted");
  const replaced = {
    last: 2,
    open: [{ number: 2 }],
    closed: [{ number: 1, how: "replaced", by: 2 }],
  };
  for (const [ticket, line] of [
    [first, "**Aviso a2: Nenhum modelo da fila respondeu**"],
    [
      withEffect(first, refused(first.effects[0]!, "no", now)),
      "**Aviso a2: Nenhum modelo da fila respondeu**",
    ],
    [withEffect(first, attempted(first.effects[0]!, now)), "Este aviso substitui o `a1`."],
    [sent(first), "Este aviso substitui o `a1`."],
  ] as const) {
    const next = tell(ticket, both);
    expect(next.notices).toMatchObject(replaced);
    expect(firstLineOf(next, next.effects.length - 1)).toBe(line);
  }
  // The type is again the one of before.
  const back = tell(sent(tell(sent(first), both)), aboutOf("attempts-exhausted"));
  expect(back.notices).toMatchObject({
    last: 3,
    open: [{ number: 3 }],
    closed: [{ by: 2 }, { number: 2, how: "replaced", by: 3 }],
  });
});

test("one that no command mentions has no number, also when it takes the place of another", () => {
  const held = (because: string) => look(stoppedBy(stopWith(["native-held"], because)), published);
  const first = tell(openTicket(), held("emergency-commit"));
  expect(first.notices).toMatchObject({ last: 0, open: [{ number: null }] });
  // The same code, and now a command helps.
  const next = tell(sent(first), held("branch-changed"));
  expect(next.notices).toMatchObject({ last: 1, open: [{ number: 1 }], closed: [] });
  expect(firstLineOf(next)).toBe("Este aviso substitui o anterior.");
  const again = tell(sent(next), held("emergency-commit"));
  expect(again.notices).toMatchObject({
    last: 1,
    open: [{ number: null }],
    closed: [{ number: 1, how: "replaced", by: null }],
  });
  expect(firstLineOf(again)).toBe("Este aviso substitui o `a1`.");
});

test("the work at risk that gets an episode takes the place of the one that had none", () => {
  const { causes, ...stop } = sampleStop("not-preserved");
  const details = { kind: "risk", risk: { ...risk, episode: null } } as const;
  const work = stoppedBy({ ...stop, causes: [{ ...causes[0]!, details }] });
  const first = sent(tell(openTicket(), look(work)));
  const next = tell(first, look(work, atRisk));
  expect(next.notices).toMatchObject({ open: [{ number: 2 }], closed: [{ number: 1, by: 2 }] });
  // The run is over, and it is still at risk.
  const retained = look(runOver(work, "r1", over), atRisk);
  expect(tell(next, retained, ["r1"]).notices.open).toMatchObject([{ number: 2 }]);
});

test("the end of the unit closes all of them, and the numbers go on in the next one", () => {
  const all = [...aboutOf("failed"), ...look({ ...fresh, requestLostSince: now })];
  const ended = unitEnded(tell(openTicket(), all));
  expect(ended.notices).toEqual({
    last: 2,
    open: [],
    closed: [1, 2].map((number) => ({ number, how: "work-over", by: null })),
  });
  expect(holds(ended, effectOf(ended, ended.effects[0]!.id)!)).toBe(false);
  const next = { ...ended, open: { ...openTicket().open!, cycle: 2 } };
  expect(tell(next, all).notices).toMatchObject({ last: 4, open: [{ number: 3 }, { number: 4 }] });
});
