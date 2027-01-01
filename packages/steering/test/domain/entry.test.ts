import { expect, test } from "vitest";
import { noCycle } from "../../src/domain/cycle.ts";
import type { Intention } from "../../src/domain/ticket/effect.ts";
import { owing } from "../../src/domain/ticket/effects.ts";
import {
  evaluated,
  evaluationAt,
  isOfOtherHistory,
  nothingToEvaluate,
  obstacleIn,
  outdated,
  type Outcome,
  refusalIn,
  unread,
} from "../../src/domain/ticket/entry.ts";
import { changedAfter } from "../../src/domain/ticket/authorship.ts";
import { newTicket, type Ticket } from "../../src/domain/ticket/ticket.ts";

const at = (time: string) => `2026-12-26T${time}.000Z`;
const item = {
  kind: "found",
  isOpen: true,
  isInSource: true,
  hasSubIssues: false,
  labels: ["go"],
} as const;
const page = {
  reference: "acme/a#41",
  title: "Title",
  url: "https://github.com/acme/a/issues/41",
  editedAt: null,
  foreignPullRequest: null,
};
const ticket = newTicket(
  { source: 1, node: "I_1", number: 41, createdAt: at("09:00:00") },
  { observation: { kind: "observed", sentAt: at("10:00:00"), item }, page },
  "go",
);
const owes = (type: "admission-label" | "close"): Ticket =>
  owing(ticket, [{ type, label: "go" } as Intention], { draw: () => "one", now: at("10:00:00") });
const delivered: Ticket = {
  ...ticket,
  delivered: { cycle: 1, url: "https://github.com/acme/a/pull/7" },
};

const alone = "A Factory confere de novo sozinha. Não mexa na label.";
const another = "Abra outro Ticket.";
const refusals = {
  "already-delivered": [
    "Este Ticket já foi entregue pelo PR https://github.com/acme/a/pull/7. Para uma demanda nova, abra outro Ticket.",
    another,
  ],
  "other-history": [
    "Este Ticket tem histórico de outra Instalação ou de outra versão da Factory. Abra outro Ticket.",
    another,
  ],
  "has-sub-issues": [
    "Este Ticket tem sub-issues, abertas ou fechadas. Ponha a label nas que faltam fazer, ou separe-as deste Ticket.",
    "A Factory confere de novo sozinha. Não mexa na label deste Ticket.",
  ],
  "claimed-by-pr": [
    "O PR https://github.com/acme/a/pull/8 já diz que resolve este Ticket. Feche-o ou retire a ligação.",
    alone,
  ],
  "too-many-comments": [
    "Este Ticket tem mais de 1 000 comentários, e a Factory não os lê todos. Abra outro Ticket.",
    another,
  ],
  "reserved-marker": [
    "O texto deste Ticket tem um marcador da Factory que ela não publicou. Retire a linha `<!-- factory:notice:x -->`.",
    alone,
  ],
} as const;
type Code = keyof typeof refusals;
const refused = (...codes: readonly Code[]) =>
  codes.map((code) => ({ code, text: refusals[code][0], howToRetry: refusals[code][1] }));
const waits = {
  "definition-unavailable": "não há Definição aplicada legível",
  "label-being-removed": "a Factory ainda está retirando a label do ciclo anterior",
};
const waiting = (code: keyof typeof waits) => ({ code, text: waits[code] });

test.for<[string, Ticket, hasDefinition: boolean, Partial<Outcome> | null]>([
  ["nothing", ticket, true, null],
  ["another effect that is due", owes("close"), true, null],
  [
    "no Definition",
    ticket,
    false,
    { refusals: null, waits: waiting("definition-unavailable"), isOfCycle: true },
  ],
  [
    "its own label still to be removed",
    owes("admission-label"),
    true,
    { refusals: null, waits: waiting("label-being-removed"), isOfCycle: true },
  ],
  [
    "a delivery",
    delivered,
    true,
    { refusals: refused("already-delivered"), waits: null, isOfCycle: false },
  ],
  [
    "a delivery and no Definition",
    delivered,
    false,
    {
      refusals: refused("already-delivered"),
      waits: waiting("definition-unavailable"),
      isOfCycle: true,
    },
  ],
])("before asking GitHub, with %s", ([, kept, hasDefinition, expected]) => {
  expect(obstacleIn(kept, hasDefinition)).toEqual(expected && { trouble: null, ...expected });
});

const good = {
  hasSubIssues: false,
  foreignPullRequest: null,
  hasOtherHistory: false,
  comments: 1000,
  body: "Text\n<!-- factory:notice:x -->",
};
const foreignPullRequest = { url: "https://github.com/acme/a/pull/8", isMerged: false };
const reserved = "<!-- factory:notice:x -->\r\nText";
test.for<[string, Partial<Parameters<typeof refusalIn>[0]>, readonly Code[]]>([
  ["a Work of another Installation", { hasOtherHistory: true }, ["other-history"]],
  ["sub-issues", { hasSubIssues: true }, ["has-sub-issues"]],
  ["a pull request of somebody else", { foreignPullRequest }, ["claimed-by-pr"]],
  ["one comment too many", { comments: 1001 }, ["too-many-comments"]],
  ["a marker in the first line", { body: reserved }, ["reserved-marker"]],
  [
    "two reasons at once",
    { hasSubIssues: true, foreignPullRequest },
    ["has-sub-issues", "claimed-by-pr"],
  ],
  [
    "a marker, which only counts without the others",
    { hasSubIssues: true, body: reserved },
    ["has-sub-issues"],
  ],
])("the whole ticket, with %s", ([, change, codes]) => {
  expect(refusalIn({ ...good, ...change })).toEqual({
    refusals: refused(...codes),
    waits: null,
    trouble: null,
    isOfCycle: false,
  });
});

test.for([
  ["eve", "`eve`, que não é do time, mudou este Ticket depois da label."],
  [null, "O GitHub não diz quando a label foi posta, e quem abriu este Ticket não é do time."],
] as const)("what is said of a label that is not of the text, with %s", ([account, why]) => {
  const reason = {
    code: "changed-after-label",
    text: `${why} Leia o texto de agora. Se ele serve, retire a label \`go\` e ponha-a de novo.`,
    howToRetry: "Retire a label e ponha-a de novo.",
  };
  // To put the label again changes nothing that a cycle sees.
  const expected = { refusals: [reason], waits: null, trouble: null, isOfCycle: true };
  expect(outdated(account, "go")).toEqual(expected);
});

const eve = { author: "eve", isPerson: true, association: "NONE" };
const second = (time: string) => `2026-12-26T${time}Z`;
const put = (time: string, label = "go") => ({ label, at: second(time) });
test.for<[string, labelings: ReturnType<typeof put>[], changes: string[], count: number | null]>([
  ["nothing changed", [put("09:00:00")], [], 0],
  ["it changed before the label", [put("09:00:01")], ["09:00:00"], 0],
  ["it changed after the label", [put("09:00:00")], ["09:00:01"], 1],
  ["nobody knows which came first", [put("09:00:00")], ["09:00:00"], 1],
  ["it changed twice after the label", [put("09:00:00")], ["09:00:01", "09:00:02"], 2],
  ["the label was put again", [put("09:00:00"), put("09:00:02")], ["09:00:01"], 0],
  ["GitHub gives the labels in another order", [put("09:00:02"), put("09:00:00")], ["09:00:01"], 0],
  ["another label was put later", [put("09:00:00"), put("09:00:02", "bug")], ["09:00:01"], 1],
  ["the label has another case", [put("09:00:00", "Go")], ["09:00:01"], 1],
  ["the label does not come", [put("09:00:00", "bug")], ["09:00:01"], null],
])("who changed the text after the label, when %s", ([, labelings, times, count]) => {
  const changes = times.map((time) => ({ ...eve, at: second(time) }));
  expect(changedAfter({ changes, labelings }, "go")?.length ?? null).toBe(count);
});

test("a whole ticket without any of them may enter", () => {
  expect(refusalIn(good)).toBeNull();
});

const id = "k3v9x0a1b2c3";
test.for<[string, body: string, isOwn: boolean, boolean]>([
  ["a claim of a unit that nobody knows", `<!-- factory:claim:${id} w1 other -->`, true, true],
  ["a cancellation of one", `<!-- factory:cancellation:${id} w1 other -->`, true, true],
  ["a claim without a unit", `<!-- factory:claim:${id} w1 -->`, true, true],
  ["a claim in the form of another Release", "<!-- factory:claim v9 -->", true, true],
  [
    "a claim of a known unit, after a transfer",
    `<!-- factory:claim:${id} w1 mine -->`,
    true,
    false,
  ],
  ["a claim that is registered here", "<!-- factory:claim:registered00 w1 other -->", true, false],
  ["a notice", `<!-- factory:notice:${id} a1 -->`, true, false],
  ["a claim that a person copied", `<!-- factory:claim:${id} w1 other -->`, false, false],
])("whether it is of another history: %s", ([, body, isOwn, expected]) => {
  const comment = { id: 1, createdAt: at("09:00:00"), isOwn, body };
  const kept = { ...ticket, publications: ["registered00"] };
  expect(isOfOtherHistory(comment, kept, (unit) => unit === "mine")).toBe(expected);
});

test("a merged pull request of somebody else is not to be closed: what is missing goes to another ticket", () => {
  const merged = { ...foreignPullRequest, isMerged: true };
  expect(refusalIn({ ...good, foreignPullRequest: merged })?.refusals).toEqual([
    {
      code: "claimed-by-pr",
      text: "O PR https://github.com/acme/a/pull/8, já integrado, diz que resolveu este Ticket. Para o que falta, abra outro Ticket.",
      howToRetry: another,
    },
  ]);
});

const subIssues = refusalIn({ ...good, hasSubIssues: true })!;
const claimed = refusalIn({ ...good, foreignPullRequest })!;
const both = refusalIn({ ...good, hasSubIssues: true, foreignPullRequest })!;
const failed = { kind: "failed", notBefore: null } as const;
/** One evaluation after the other, each at its time. */
const after = (...all: readonly [time: string, outcome: Outcome][]): Ticket =>
  all.reduce(
    (kept, [time, outcome]) =>
      evaluated(kept, outcome, {
        observation: 1,
        definition: "D1",
        cycle: at("10:00:00"),
        at: at(time),
      }),
    ticket,
  );
const episodes = (kept: Ticket) =>
  kept.evaluation!.refusals.map(({ code, since }) => `${code} ${since.slice(11, 16)}`);

test("a reason keeps the instant when it began, until it goes away; and what nobody could see takes none away", () => {
  const first = ["10:01:00", subIssues] as const;
  const second = ["10:02:00", both] as const;
  expect(episodes(after([...first], [...second]))).toEqual([
    "has-sub-issues 10:01",
    "claimed-by-pr 10:02",
  ]);
  expect(episodes(after([...first], ["10:03:00", claimed], ["10:04:00", both]))).toEqual([
    "has-sub-issues 10:04",
    "claimed-by-pr 10:03",
  ]);
  const wait = obstacleIn(ticket, false)!;
  const unseen = after([...first], ["10:05:00", unread(ticket, failed, at("10:05:00"))]);
  expect(episodes(unseen)).toEqual(["has-sub-issues 10:01"]);
  expect(episodes(after([...first], ["10:06:00", wait]))).toEqual(["has-sub-issues 10:01"]);
  expect(episodes(after([...first], ["10:07:00", nothingToEvaluate]))).toEqual([]);
});

test("a reading that failed says when it is tried again, each time later", () => {
  const once = after(["10:00:00", unread(ticket, failed, at("10:00:00"))]);
  expect(once.evaluation!.waits).toEqual({
    code: "reading-failed",
    text: "a leitura do Ticket falhou; nova tentativa em 2026-12-26 10:01 UTC",
  });
  expect(unread(once, failed, at("10:01:00")).trouble!.retryAt).toBe(at("10:03:00"));
});

const now = at("10:30:00");
const cycle = { ...noCycle, definition: "D1", endedAt: at("10:00:00") };
const unavailable = after(["10:00:00", obstacleIn(ticket, false)!]);
const inTrouble = after([
  "10:00:00",
  unread(ticket, { ...failed, notBefore: at("11:00:00") }, now),
]);
test.for<[string, Ticket, Partial<typeof cycle>, string | null]>([
  ["nobody evaluated it", ticket, {}, now],
  ["nothing changed", after(["10:00:00", subIssues]), {}, null],
  ["another cycle ended", after(["10:00:00", subIssues]), { endedAt: now }, null],
  ["the ticket changed", { ...after(["10:00:00", subIssues]), observations: 2 }, {}, now],
  ["the Definition changed", after(["10:00:00", subIssues]), { definition: "D2" }, now],
  ["it waits for what the batch does not show, in the same cycle", unavailable, {}, null],
  ["it waits for what the batch does not show", unavailable, { endedAt: now }, now],
  ["the reading failed", { ...inTrouble, observations: 2 }, { endedAt: now }, at("11:00:00")],
  [
    "the reading failed, and the clock went back",
    after(["10:40:00", unread(ticket, failed, at("10:40:00"))]),
    {},
    now,
  ],
])("when it is evaluated again, after %s", ([, kept, change, expected]) => {
  expect(evaluationAt(kept, { ...cycle, ...change }, now)).toBe(expected);
});
