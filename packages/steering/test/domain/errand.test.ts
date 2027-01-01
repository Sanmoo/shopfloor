import { sampleStop } from "@factory/execution/api-test/run-events";
import { describe, expect, test } from "vitest";
import { readCommand } from "../../src/domain/commands/command.ts";
import type { Answer, Errand, Reply, WorkAct } from "../../src/domain/commands/given.ts";
import type { About } from "../../src/domain/ticket/notice.ts";
import { mentionedIn } from "../../src/domain/ticket/notices.ts";
import type { Ticket } from "../../src/domain/ticket/ticket.ts";
import { answerIn, obeyed } from "../../src/domain/work/commands.ts";
import type { Findings } from "../../src/domain/work/evaluation.ts";
import { environmentReleased, stopOpened, stopResolved } from "../../src/domain/work/events.ts";
import { noticesOf } from "../../src/domain/work/notices.ts";
import type { Spent, Stop, StopCode } from "../../src/domain/work/run.ts";
import { canceled, interrupted, runAsked, runOver, type Work } from "../../src/domain/work/work.ts";
import { openTicket } from "../open-unit.ts";
import { asked, newWork, nothingFound, over, published } from "../runs.ts";

const now = "2026-12-26T10:00:00.000Z";
const line = (form: string) => `factory ticket 'acme/a#41' ${form}`;
const waiting = newWork("github:1:41");
const running = runAsked(waiting, asked("r1"));

/** With what its run spent, as the last evaluation saw it. */
const spending = (work: Work, spent: Partial<Spent>): Work => ({
  ...work,
  currentRun: {
    ...work.currentRun!,
    seen: { doing: "stopped", until: null, spent: { ...work.currentRun!.seen.spent, ...spent } },
  },
});
const ninety = { seconds: 5400, costMicroUsd: 3_200_000 };
/** One stop, with the causes of all of these. */
function stopBy(...codes: readonly StopCode[]): Stop {
  const causes = codes.flatMap((code) => sampleStop(code).causes);
  return { ...sampleStop(codes[0]!), causes };
}
const stopped = (stop: Stop, work = running): Work =>
  stopOpened(spending(work, ninety), { run: "r1", number: 1 }, stop);

/** The ticket says all that there is to say of the Work, from `a1` on. */
function saying(work: Work, found: Findings = nothingFound) {
  const ticket = openTicket();
  const all: readonly About[] = noticesOf(work, found, [], now);
  const open = all.map((about, index) => ({
    id: `notice ${index}`,
    number: index + 1,
    openedAt: now,
    comment: null,
    replaces: null,
    about,
  }));
  return { ...ticket, notices: { last: open.length, open, closed: [] } } satisfies Ticket;
}
function give(text: string, work: Work, ticket: Ticket = saying(work)) {
  const reading = readCommand(text);
  if (reading.kind !== "read") throw new Error(`${text} is no command`);
  let ids = 0;
  const around = {
    ticket,
    now,
    settle: (next: Work) => next,
    newId: () => `1-${(ids += 1)}`,
  };
  const next = obeyed(work, { id: "1-c1", act: reading.act as WorkAct }, around);
  return { next, answer: answerIn(next, "1-c1") as Exclude<Answer, "pending"> };
}
/** Without the identities. */
const tasksOf = (answer: Answer) =>
  (answer as Errand).tasks.map(({ id, ...task }) =>
    id && Object.keys(task).length === 1 ? task.kind : task,
  );
const textOf = (answer: Answer) => (answer as Reply).text;

const risk = { kind: "save-in-run", episode: "0b0c2f8e-6d2b-4d0c-9a35-0f5a1f1c2d3e" };
/** What each cause needs. All but the one without a command. */
const ofCause = {
  "attempts-exhausted": ["grantAttempt"],
  failed: ["grantAttempt"],
  "output-invalid": ["grantAttempt"],
  "preparation-blocked": ["checkAgain"],
  "process-unreadable": ["checkAgain"],
  "queue-exhausted": ["restartQueue"],
  "access-blocked": ["checkAgain"],
  "time-exhausted": [{ kind: "setLimit", limit: "minutes", value: 120, before: 90 }, "proceed"],
  "cost-exhausted": [{ kind: "setLimit", limit: "minutes", value: 120, before: 90 }, "proceed"],
  "reserve-exhausted": ["proceed"],
  "not-preserved": [risk],
  "native-held": ["checkAgain"],
  "native-refused": ["grantAttempt"],
  "native-unresolved": ["look-again"],
  "internal-failure": ["checkAgain"],
} satisfies Record<Exclude<StopCode, "condition-without-value">, readonly unknown[]>;

describe("what `a1 discard` asks for", () => {
  const cause = { code: "sandbox-silent", text: "o ambiente não responde" };
  const open = { episode: "e1", cause, safePoint: null, atRisk: [], dataMissing: true };
  const found: Findings = { ...nothingFound, risks: [open] };
  /** What the run that stopped says of it. */
  const stopOf = (episode: string | null): Stop => ({
    ...sampleStop("not-preserved"),
    causes: sampleStop("not-preserved").causes.map((each) => ({
      ...each,
      details: { kind: "risk", risk: { ...open, episode } },
    })),
  });
  const discard = { kind: "discard", episode: "e1", code: "64b23e" };

  test.for<readonly [what: string, Work, readonly unknown[]]>([
    ["the run stopped because of it", stopped(stopOf("e1")), [discard, "continueFromSafePoint"]],
    [
      "the run stopped before Engineering could say which one it was",
      stopped(stopOf(null)),
      [discard, "continueFromSafePoint"],
    ],
    ["no run goes on", waiting, [discard]],
  ])("%s", ([, work, expected]) => {
    expect(tasksOf(give("a1 discard 64b23e", work, saying(work, found)).answer)).toEqual(expected);
  });

  test("it waits for what was not saved to leave the stop, and not for another cause of it", () => {
    const [cause] = sampleStop("access-blocked").causes;
    const both = { ...stopOf("e1"), causes: [...stopOf("e1").causes, cause!] };
    const work = stopped(both);
    const { answer } = give("a1 discard 64b23e", work, saying(work, found));
    expect(answer).toMatchObject({ on: { causes: ["not-preserved"] } });
  });

  test("nobody can accept the loss of what has no episode, nor of what is not at risk", () => {
    for (const work of [stopped(stopOf(null)), stopped(stopBy("failed"))]) {
      const next = line("a1 resume");
      expect(give("a1 discard", work).answer).toMatchObject({ code: "act-not-accepted", next });
    }
  });
});

describe("what `a1 resume` asks for", () => {
  test.for(Object.entries(ofCause))("of a run that stops by %s: %o", ([cause, expected]) => {
    const code = cause as StopCode;
    const isLimit = code.endsWith("-exhausted") && sampleStop(code).causes[0]!.limits !== null;
    const { answer } = give(`a1 resume${isLimit ? " minutes 120" : ""}`, stopped(stopBy(code)));
    expect(tasksOf(answer)).toEqual(expected);
  });

  test.for<readonly [readonly StopCode[], readonly unknown[]]>([
    [
      ["attempts-exhausted", "queue-exhausted"],
      ["grantAttempt", "restartQueue"],
    ],
    // One question is enough for both.
    [["access-blocked", "internal-failure"], ["checkAgain"]],
    [["not-preserved", "access-blocked"], [risk]],
    [
      ["failed", "time-exhausted"],
      [{ kind: "setLimit", limit: "minutes", value: 91, before: 90 }, "grantAttempt", "proceed"],
    ],
  ])("of a stop with %o: %o", ([codes, expected]) => {
    const work = stopped(stopBy(...codes));
    const hasLimit = codes.includes("time-exhausted");
    const { answer } = give(`a1 resume${hasLimit ? " minutes 91" : ""}`, work);
    expect(tasksOf(answer)).toEqual(expected);
  });

  test("each request has an identity of its own, kept before it goes out", () => {
    const { answer } = give("a1 resume minutes 120 cost 20", stopped(stopBy("time-exhausted")));
    expect((answer as Errand).tasks.map(({ id }) => id)).toEqual(["1-1", "1-2", "1-3"]);
  });

  test("a cause that nobody can take away is not waited for", () => {
    const { answer } = give("a1 resume", stopped(stopBy("failed", "condition-without-value")));
    expect(answer).toMatchObject({ on: { causes: ["failed"] } });
  });

  test("the causes are the ones of now, and not the ones that the ticket still shows", () => {
    const ticket = saying(stopped(stopBy("attempts-exhausted")));
    const both = stopBy("attempts-exhausted", "queue-exhausted");
    expect(tasksOf(give("a1 resume", stopped(both), ticket).answer)).toEqual([
      "grantAttempt",
      "restartQueue",
    ]);
  });

  const cause = { code: "sandbox-silent", text: "o ambiente não responde" };
  const atRisk = { episode: "e1", cause, safePoint: null, atRisk: [], dataMissing: true };
  test("what may be lost after the run", () => {
    const ended = runOver(running, "r1", over);
    const ticket = saying(ended, { ...published, risks: [atRisk] });
    expect(tasksOf(give("a1 resume", ended, ticket).answer)).toEqual([
      { kind: "save-after-run", episode: "e1" },
    ]);
  });

  test("the file with the request", () => {
    const { answer } = give("a1 resume", { ...waiting, requestLostSince: now });
    expect(tasksOf(answer)).toEqual(["read-request"]);
  });
});

describe.for(Object.keys(ofCause) as StopCode[])("the notice of a run that stops by %s", (code) => {
  const isOfWork = code === "reserve-exhausted";
  const used = { seconds: 240 * 60 + 1, costMicroUsd: 30_000_001 };
  const work = isOfWork ? spending(stopped(stopBy(code)), used) : stopped(stopBy(code));
  const ticket = saying(work);

  test("the line to resume that the team reads is taken", () => {
    const mentioned = mentionedIn(ticket, 1);
    const [act] = mentioned.kind === "open" ? mentioned.acts : [];
    const text = act!
      .replace(line(""), "")
      .replace("minutes <n>", `minutes ${isOfWork ? 242 : 91}`)
      .replace("cost <n>", `cost ${isOfWork ? "30,02" : "3,21"}`);
    expect(give(text, work, ticket).answer).toMatchObject({ kind: "errand" });
  });

  test("a limit is taken only if it speaks of one", () => {
    const isLimit = ["time-exhausted", "cost-exhausted", "reserve-exhausted"].includes(code);
    const limited = give("a1 limit minutes 500", work, ticket).answer;
    const resumed = give("a1 resume minutes 500 cost 99", work, ticket).answer;
    expect([limited, resumed]).toMatchObject(
      isLimit
        ? [{ kind: isOfWork ? "accepted" : "errand" }, { kind: "errand" }]
        : [{ code: "act-not-accepted" }, { code: "limit-not-applicable" }],
    );
  });
});

describe("a limit that leaves nothing", () => {
  const time = stopped(stopBy("time-exhausted"));
  const refused = (text: string, next: string) => ({
    kind: "refused",
    code: "no-balance",
    text,
    next: line(next),
  });
  test.for<readonly [string, string, string]>([
    [
      "a1 resume",
      "Falta saldo de tempo: usou 90 de 90 minutos. Use `factory ticket 'acme/a#41' a1 resume minutes <n>`, com um número maior que 90.",
      "a1 resume minutes <n>",
    ],
    [
      "a1 resume minutes 90",
      "Falta saldo de tempo: usou 90 de 90 minutos. Use `factory ticket 'acme/a#41' a1 resume minutes <n>`, com um número maior que 90.",
      "a1 resume minutes <n>",
    ],
    // The line brings the other one again: nothing of this command stays.
    [
      "a1 resume minutes 120 cost 3",
      "Falta saldo de custo: usou US$ 3,20 de US$ 12,50. Use `factory ticket 'acme/a#41' a1 resume minutes <n> cost <n>`, com números maiores que 90 e 3,20.",
      "a1 resume minutes <n> cost <n>",
    ],
    [
      "a1 resume cost 3,2",
      "Falta saldo de tempo e de custo: usou 90 de 90 minutos, e US$ 3,20 de US$ 12,50. Use `factory ticket 'acme/a#41' a1 resume minutes <n> cost <n>`, com números maiores que 90 e 3,20.",
      "a1 resume minutes <n> cost <n>",
    ],
  ])("%s", ([text, said, next]) => {
    const { answer, next: after } = give(text, time);
    expect(answer).toEqual(refused(said, next));
    expect({ ...after, commands: [] }).toEqual(time);
  });

  test("the limit of the whole Work is the one that is over", () => {
    const work = spending(time, { seconds: 240 * 60 });
    expect(give("a1 resume minutes 500", work).answer).toEqual(
      refused(
        "Falta saldo de tempo no limite total do Trabalho: usou 240 de 240 minutos. Use `factory ticket 'acme/a#41' limit minutes <n>`, com um número maior que 240. Depois, repita o comando.",
        "limit minutes <n>",
      ),
    );
  });

  test("of a notice about the whole Work, with a run and before another one", () => {
    const own = spending(stopped(stopBy("reserve-exhausted")), { seconds: 240 * 60 });
    const between = { ...runOver(own, "r1", over), limits: { ...waiting.limits, minutes: 91 } };
    const said = (used: string, least: number) =>
      refused(
        `Falta saldo de tempo: usou ${used} minutos. Use \`factory ticket 'acme/a#41' a1 resume minutes <n>\`, com um número maior que ${least}.`,
        "a1 resume minutes <n>",
      );
    const { answer, next } = give("a1 resume minutes 230", own);
    expect(answer).toEqual(said("240 de 240", 240));
    expect(next.limits).toEqual(own.limits);
    // Without a whole minute, no run begins.
    const almost = { ...between, limits: { ...between.limits, minutes: 90 } };
    expect(give("a1 resume", almost).answer).toEqual(said("90 de 90", 90));
  });
});

describe("the limit of the whole Work", () => {
  const over90 = runOver(running, "r1", { outcome: "ended", spent: { ...over.spent } });
  const between = { ...over90, limits: { ...waiting.limits, minutes: 90 } };

  test("before another run: it is fixed, and the notice has nothing else to wait for", () => {
    const { answer, next } = give("a1 resume minutes 300 cost 40", between);
    expect(next.limits).toEqual({ minutes: 300, costMicroUsd: 40_000_000 });
    expect(answer).toEqual({
      kind: "accepted",
      text: "a1 resolvido: limite total de tempo de 90 para 300 minutos; limite total de custo de US$ 30,00 para US$ 40,00. Estado: na fila.",
    });
    const fixed = { ...between, limits: next.limits };
    const late = give("a1 resume", fixed, saying(between));
    expect(textOf(late.answer)).toBe("a1 resolvido. Estado: na fila.");
  });

  test("with a run that stopped because of it: the run has to hear it", () => {
    const work = spending(stopped(stopBy("reserve-exhausted")), { seconds: 240 * 60 });
    const { answer, next } = give("a1 resume minutes 300", work);
    expect(next.currentRun!.reserve).toMatchObject({ minutes: 300, version: 2, confirmed: 1 });
    expect(answer).toMatchObject({
      hadEffect: true,
      done: ["limite total de tempo de 240 para 300 minutos"],
      on: { run: "r1", causes: ["reserve-exhausted"] },
    });
  });

  test("only fixed: who reads the answer knows that the Work did not go on, and what makes it", () => {
    const lineAfter = (text: string, work = between) =>
      textOf(give(text, work, saying(between)).answer);
    const said = (to: string, form: string) =>
      `O limite total de tempo do Trabalho w1 foi de 90 para ${to}. Para continuar: \`${line(form)}\`.`;
    for (const text of ["a1 limit minutes 300", "limit minutes 300"])
      expect(lineAfter(text)).toBe(said("300 minutos", "a1 resume"));
    for (const text of ["a1 limit minutes 1", "limit minutes 1"])
      expect(lineAfter(text)).toBe(said("1 minuto", "a1 resume minutes <n>"));
  });
});

test.for<readonly [string, Stop, string]>([
  [
    "a1 limit minutes 120",
    stopBy("time-exhausted"),
    "O limite de tempo desta atividade foi de 90 para 120 minutos.",
  ],
])("%s: only the limit changes", ([text, stop]) => {
  const { answer } = give(text, stopped(stop));
  expect(answer).toMatchObject({ kind: "errand", resumes: false });
  expect(tasksOf(answer)).toEqual([{ kind: "setLimit", limit: "minutes", value: 120, before: 90 }]);
});

describe("an act that does not fit the notice", () => {
  const withoutCost = () => {
    const stop = stopBy("time-exhausted");
    const [cause] = stop.causes;
    return { ...stop, causes: [{ ...cause!, limits: { minutes: 90, costMicroUsd: null } }] };
  };
  const accepts = (form: string) => ({ next: line(form), rest: `Aceita: \`${line(form)}\`.` });
  test.for<readonly [string, Stop, code: string, said: string, form: string]>([
    [
      "a1 resume cost 5",
      stopBy("attempts-exhausted"),
      "limit-not-applicable",
      "a1 não fala de custo.",
      "a1 resume",
    ],
    [
      "a1 limit minutes 5",
      stopBy("access-blocked"),
      "act-not-accepted",
      "a1 não aceita esse comando.",
      "a1 resume",
    ],
    [
      "a1 limit cost 5",
      withoutCost(),
      "limit-not-applicable",
      "a1 não fala de custo.",
      "a1 resume minutes <n>",
    ],
  ])("%s", ([text, stop, code, said, form]) => {
    const { next, rest } = accepts(form);
    expect(give(text, stopped(stop)).answer).toEqual({
      kind: "refused",
      code,
      text: `${said} ${rest}`,
      next,
    });
  });
});

describe("a notice that says what is not so any more, before the ticket hears it", () => {
  const work = stopped(stopBy("time-exhausted"));
  const ticket = saying(work);
  const { stop } = sampleStop("time-exhausted");
  const resolved = stopResolved(work, { run: "r1", number: 2 }, stop);

  test("the stop is over", () => {
    for (const text of ["a1 resume", "a1 resume minutes 500"])
      expect(give(text, resolved, ticket).answer).toEqual({
        kind: "accepted",
        text: "a1 já tinha se resolvido quando o comando chegou. Estado: em execução.",
      });
    // It had let go of its slot.
    const { allocation } = asked("r1");
    const queued = environmentReleased(resolved, { run: "r1", number: 3 }, allocation);
    expect(textOf(give("a1 resume", queued, ticket).answer)).toContain("Estado: na fila.");
    expect(textOf(give("a1 limit cost 9", resolved, ticket).answer)).toBe(
      "a1 já tinha se resolvido quando o comando chegou, e o limite não mudou.",
    );
  });

  test("the run is over", () => {
    expect(give("a1 resume", runOver(work, "r1", over), ticket).answer).toMatchObject({
      code: "ref-superseded",
      text: "a1 não vale mais: aquela execução terminou.",
    });
  });

  test("the cause is another one, without a limit", () => {
    const other = { ...stopBy("access-blocked"), stop };
    const changed = stopOpened(work, { run: "r1", number: 2 }, other);
    expect(give("a1 resume minutes 500", changed, ticket).answer).toMatchObject({
      code: "ref-superseded",
      text: "a1 não vale mais: o problema mudou.",
    });
  });
});

describe("a reference that is not of an open notice", () => {
  const work = stopped(stopBy("attempts-exhausted"));
  const { notices, ...ticket } = saying(work);
  const closed = (how: "resolved" | "replaced" | "run-over" | "work-over", by: number | null) => ({
    number: 7,
    how,
    by,
  });
  const saidOf = (text: string, one: ReturnType<typeof closed>) =>
    give(text, work, { ...ticket, notices: { ...notices, closed: [one] } }).answer;
  test.for<readonly [ReturnType<typeof closed>, code: string, text: string]>([
    [closed("resolved", null), "ref-closed", "a7 não está mais aberto."],
    [closed("replaced", 1), "ref-superseded", "a7 não vale mais: o problema mudou. Agora vale a1."],
    [closed("replaced", 6), "ref-superseded", "a7 não vale mais: o problema mudou."],
    [closed("run-over", null), "ref-superseded", "a7 não vale mais: aquela execução terminou."],
    [closed("work-over", null), "ref-superseded", "a7 não vale mais: o Trabalho terminou."],
  ])("closed as %o", ([one, code, text]) => {
    for (const command of ["a7 resume", "a7 limit cost 3"])
      expect(saidOf(command, one)).toEqual({ kind: "refused", code, text, next: null });
  });

  test("it never was: the open ones that take a command are listed", () => {
    expect(textOf(give("a9 resume", work).answer)).toBe(
      "a9 não existe neste Ticket. Abertos: a1: A atividade `build` falhou 3 vezes.",
    );
    const stuck = stopped(stopBy("condition-without-value"));
    const ticket = saying(stuck);
    const [notice] = ticket.notices.open;
    const open = [{ ...notice!, number: null }];
    const silent = { ...ticket, notices: { ...ticket.notices, open } };
    expect(textOf(give("a9 resume", stuck, silent).answer)).toBe(
      "a9 não existe neste Ticket. Nenhum Aviso aberto espera um comando.",
    );
  });
});

test("who resumes reads every notice that is open, and who did not have to, what goes on from them", () => {
  const work = stopped(stopBy("attempts-exhausted"));
  expect(textOf(give("resume", interrupted(work, now), saying(work)).answer)).toBe(
    "A interrupção do Trabalho w1 acabou. Ainda impede o Trabalho: a1: A atividade `build` falhou 3 vezes.",
  );
  expect(give("resume", work).answer).toEqual({
    kind: "refused",
    code: "not-interrupted",
    text: "O Trabalho w1 não está interrompido. Para seguir depois de um Aviso: `factory ticket 'acme/a#41' a1 resume`.",
    next: line("a1 resume"),
  });
});

test.for<readonly [string, Work, string]>([
  [
    "is being canceled",
    canceled(stopped(stopBy("failed")), { code: "label-removed", text: "one" }),
    "already-canceling",
  ],
])("a Work that %s takes nothing about a notice", ([, work, code]) => {
  const ticket = saying(stopped(stopBy("failed")));
  for (const text of ["a1 resume", "a1 limit cost 9"])
    expect(give(text, work, ticket).answer).toMatchObject({ kind: "refused", code });
});
