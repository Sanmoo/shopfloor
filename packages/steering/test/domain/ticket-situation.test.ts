import { expect, test } from "vitest";
import { type Cycle, noCycle, readAtOf, sourceShown } from "../../src/domain/cycle.ts";
import type { Source } from "../../src/domain/source.ts";
import { newEffect } from "../../src/domain/ticket/effect.ts";
import type { NoticeFacts } from "../../src/domain/texts/notice.ts";
import { commandShown, effectsShown, noticesTold } from "../../src/domain/ticket/situation.ts";
import type { Ticket } from "../../src/domain/ticket/ticket.ts";
import { sampleStop } from "@factory/execution/api-test/run-events";
import { troubled } from "../../src/domain/trouble.ts";
import { openTicket } from "../open-unit.ts";

const now = "2026-12-26T10:00:00.000Z";
const ticket = openTicket();
const saying = (facts: NoticeFacts, number: number | null = 1): Ticket => {
  const about = { key: "one", stop: null, run: null, facts };
  const notice = { id: "n", number, openedAt: now, comment: 9, replaces: null, about };
  return { ...ticket, notices: { last: 1, open: [notice], closed: [] } };
};

test("what GitHub and an agent wrote is whole, as it came, and apart from what the Factory says", () => {
  const { step, causes } = sampleStop("native-refused");
  const cause = {
    ...causes[0]!,
    fact: { code: "provider-refused", text: "O GitHub recusou o envio." },
    details: {
      kind: "native",
      operation: "publish",
      details: { kind: "message", message: "remote: error\r\nremote: <b>@ana" },
    },
  } as const;
  const facts = {
    code: "publish-blocked",
    step,
    cause,
    causes: [],
    branch: null,
    tip: null,
  } as const;
  const [blocked] = noticesTold(saying(facts), () => true);
  expect(blocked!.lines.at(-1)).toBe("Para desistir: retire a label `go`.");
  expect(blocked!.quoted).toEqual([
    { from: "O que o GitHub respondeu", text: "remote: error\r\nremote: <b>@ana" },
  ]);

  const show = [
    { kind: "text", title: "Resumo\nfinal", text: "Uma linha.\nOutra, para @ana." },
    { kind: "alerts", alerts: ["Falta a chave."] },
  ] as const;
  const [silent] = noticesTold(
    saying({ code: "needs-intervention", why: "asked", show }, null),
    () => true,
  );
  expect(silent).toMatchObject({ notice: null, acts: [], who: "ticket" });
  expect(silent!.lines).toHaveLength(2);
  expect(silent!.quoted).toEqual([
    { from: "O que o agente escreveu em «Resumo final»", text: "Uma linha.\nOutra, para @ana." },
    { from: "O que o agente escreveu em «Alertas»", text: "- Falta a chave." },
  ]);
});

test("a command that somebody still carries out is pending", () => {
  const act = { type: "resume-notice", notice: 1, limits: [] } as const;
  const errand = {
    kind: "errand",
    notice: 1,
    since: now,
    resumes: true,
    on: null,
    tasks: [],
    before: null,
    hadEffect: false,
    done: [],
    loss: null,
  } as const;
  const given = { by: "ana", at: now, text: "a1 resume" };
  expect(commandShown({ id: "1", ...given, asks: { kind: "read", act }, answer: errand })).toEqual({
    ...given,
    state: "pending",
    result: null,
  });
  const discard = {
    kind: "discard-work",
    unit: "u1",
    cycle: 1,
    episode: null,
    code: null,
  } as const;
  const asks = { kind: "read", act: { type: "discard-work", cycle: 1, code: null } } as const;
  expect(commandShown({ id: "2", ...given, asks, answer: discard })).toMatchObject({
    state: "pending",
    result: null,
  });
});

test("what a Work left at risk is a notice too", () => {
  const cause = { code: "one", text: "one" };
  const risk = { cause, atRisk: [], dataMissing: true };
  const intention = { type: "left-at-risk", unit: "u1", cycle: 1, pullRequest: 7, risk } as const;
  const effect = newEffect("one", intention, { now, readFrom: null });
  expect(effectsShown({ ...ticket, effects: [effect] }, false)).toMatchObject([{ type: "notice" }]);
});

test("an effect that only has to end is not shown: nobody waits for it", () => {
  const intention = { type: "admission-label", label: "go" } as const;
  const effect = newEffect("one", intention, { now, readFrom: null });
  const claim = {
    ...effect,
    intention: { type: "claim", cycle: 9, unit: "u9", readAt: now, label: "go" },
  } as const;
  const owing = { ...ticket, effects: [effect, claim] };
  expect(effectsShown(owing, false).map(({ type }) => type)).toEqual(["admission-label"]);
  const observation = { kind: "observed", sentAt: now, item: { kind: "gone" } } as const;
  expect(effectsShown({ ...owing, observation }, false)).toEqual([]);
});

const source: Source = {
  name: "a-issues",
  declared: "acme/a",
  label: "go",
  found: { number: 1, node: "R_1", name: "acme/a", hasIssues: true },
  isToFind: false,
  trouble: null,
};
const at = (time: string) => `2026-12-26T${time}:00.000Z`;
const trouble = { failures: 1, retryAt: at("11:04"), isLimited: false, readAt: at("10:30") };
test("what fails again was last read before it failed for the first time", () => {
  const attempt = { startedAt: at("11:04"), next: at("11:05"), readAt: at("11:03") };
  const why = { kind: "failed", notBefore: null } as const;
  expect(troubled(trouble, why, attempt).readAt).toBe(at("10:30"));
  expect(troubled(null, why, attempt).readAt).toBe(at("11:03"));
});

const cycle: Cycle = { ...noCycle, startedAt: at("11:00"), endedAt: at("11:00") };
const closed = { ...ticket, open: null, asksToEnter: false };
const gone = { ...ticket, observation: { ...ticket.observation, item: { kind: "gone" } } } as const;
const entered = { ...ticket, observation: { ...ticket.observation, sentAt: at("11:01") } };
test.each<[string, Ticket, Partial<Cycle>, Partial<Source> | null, string]>([
  ["in the last cycle, which changed nothing", ticket, {}, {}, at("11:00")],
  ["before the ticket failed", ticket, { unread: { one: trouble } }, {}, at("10:30")],
  ["before its source failed", ticket, {}, { trouble }, at("10:30")],
  ["before every reading failed", ticket, { trouble }, {}, at("10:30")],
  [
    "before every reading failed, since the first one",
    ticket,
    { trouble: { ...trouble, readAt: null } },
    {},
    now,
  ],
  ["by the entry, after the cycle", entered, {}, {}, at("11:01")],
  ["nobody reads it after its end", closed, {}, {}, now],
  ["nobody reads what is gone", gone, {}, {}, now],
  ["its source is not read any more", ticket, {}, null, now],
])("when a ticket was last read: %s", (_what, read, change, ofSource, readAt) => {
  const from = ofSource === null ? undefined : { ...source, ...ofSource };
  expect(readAtOf("one", read, { ...cycle, ...change }, from)).toBe(readAt);
});

test.each<[string, Partial<Source>, Partial<Cycle>, object]>([
  ["read", {}, {}, { source: "a-issues", readAt: at("11:00"), problem: null }],
  ["never found", { found: null }, {}, { readAt: null }],
  ["it left the Definition", { name: null }, {}, { source: "acme/a" }],
  ["it left, and nobody found it", { name: null, found: null }, {}, { source: "acme/a" }],
  [
    "it failed",
    { trouble },
    {},
    {
      readAt: at("10:30"),
      problem: {
        code: "batch-failed",
        text: "a última leitura do GitHub falhou; nova tentativa em 2026-12-26 11:04 UTC",
      },
    },
  ],
  ["the quota is low", {}, { isDiscoverySuspended: true }, { discoverySuspended: true }],
])("what is known of a source: %s", (_what, change, ofCycle, shown) => {
  expect(sourceShown({ ...source, ...change }, { ...cycle, ...ofCycle })).toMatchObject(shown);
});
