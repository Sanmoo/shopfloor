import type { sampleChange } from "@factory/engineering/api-test/change-situation";
import { sampleRisk } from "@factory/engineering/api-test/preservation-risk";
import { sampleStop } from "@factory/execution/api-test/run-events";
import { describe, expect, test } from "vitest";
import type { Effect, Intention } from "../../src/domain/ticket/effect.ts";
import { effectSaid } from "../../src/domain/ticket/check.ts";
import type { Ticket } from "../../src/domain/ticket/ticket.ts";
import type { FailedStep, Work } from "../../src/domain/work/work.ts";
import { label } from "./installation.ts";
import { elsewhere, inconclusive, type Linked, linked, merged, undetermined } from "./linked.ts";

const line = "factory ticket 'acme/a#41'";
type Change = ReturnType<typeof sampleChange>;
const instant = (minute: number) => `2026-12-26T09:${String(minute).padStart(2, "0")}:00.000Z`;

/** With what a check hears. */
function checking<Place extends Linked>(place: Place) {
  const { kept, id, works, engineering } = place;
  const unitOf = (cycle: number) => works().find(({ work }) => work.cycle === cycle)!.unit;
  /** What came of it, after so many minutes. */
  const check = async (minutes = 4) => {
    await place.give("check");
    await place.go(minutes);
    return kept.replies.get(`1-c${place.asked.length}`)?.text;
  };
  return {
    ...place,
    unitOf,
    check,
    /** What the loop does next for the only command that others have to carry out. */
    advance: () => {
      const mine = place.process();
      const object = mine.objects().find((each) => each.startsWith("command/"))!;
      return mine.plan(object).due[0]!.run(mine.stopping.signal);
    },
    /** Without what still holds the Work. */
    first: async () => (await check())?.split("\n")[0],
    /** From now on, Engineering says this of the unit. */
    say: (cycle: number, change: Partial<Change>) => {
      const unit = unitOf(cycle);
      const before = engineering.changeSituation.kept.get(unit) as Change;
      engineering.changeSituation.kept.set(unit, { ...before, ...change });
    },
    alter: (change: (ticket: Ticket) => Partial<Ticket>) => {
      const ticket = kept.tickets.get(id)!;
      kept.tickets.set(id, { ...ticket, ...change(ticket) });
    },
    alterWork: (cycle: number, change: Partial<Work>) =>
      void kept.works.set(unitOf(cycle), { ...kept.works.get(unitOf(cycle))!, ...change }),
  };
}

/** An agent is at work, and nothing stopped. */
async function working() {
  const place = await linked();
  place.label();
  await place.go(2);
  return checking(place);
}
/** `w1` was canceled, and what its agent did last is only in its sandbox. */
async function retained(hasPullRequest = false) {
  const place = await working();
  if (hasPullRequest) place.publish(false);
  place.fail();
  await place.go(1);
  await place.cancel();
  await place.go(2);
  expect(place.works()[0]!.work.status).toBe("ended");
  return place;
}
/** `w1` was canceled with its pull request open. */
async function left() {
  const place = await working();
  place.publish();
  await place.go(2);
  await place.cancel();
  await place.go(2);
  return place;
}
const pending = (effect: string, type: Change["effects"][number]["type"]) => ({
  effect,
  type,
  since: instant(0),
  nextAt: null,
  lastCheckedAt: null as string | null,
});
/** The calendar of the effect is over. */
const exhausted = (id: string, intention: Intention, refusal: string | null = null): Effect => ({
  id,
  intention,
  since: instant(0),
  steps: 31,
  steppedAt: instant(0),
  nextAt: null,
  readFrom: null,
  pass: null,
  sending: null,
  refusal,
});
const failed = (step: FailedStep["step"]): FailedStep => ({
  step,
  failures: 3,
  since: instant(0),
  retryAt: "2026-12-26T23:00:00.000Z",
  code: "inconclusive",
  reason: null,
});

describe("nothing stopped", () => {
  test("no Work, one that goes on, and one that an act holds", async () => {
    const place = checking(await linked());
    place.label();
    await place.look();
    expect(await place.give("check")).toEqual({
      kind: "accepted",
      text: "Nada parado neste Ticket.",
    });
    await place.go(2);
    expect(await place.check()).toBe("Nada parado neste Ticket.");
    place.stop(sampleStop("failed"));
    await place.go(1);
    await place.give("interrupt");
    expect(await place.check()).toBe(
      `Nada para tentar de novo neste Ticket.\nAinda impede o Trabalho: ele está interrompido (\`${line} resume\`); a1: A atividade \`build\` parou por um erro que repetir não resolve.`,
    );
  });
});

test("a run stops meanwhile: the answer waits for the ticket to say it", async () => {
  const place = await working();
  const { give, stop, go, kept, advance } = place;
  await give("check");
  stop(sampleStop("failed"));
  await advance();
  expect(await advance()).toEqual({ waitSeconds: 1 });
  expect(kept.replies.size).toBe(0);
  await go(2);
  expect(kept.replies.get("1-c1")!.text).toContain("Ainda impede o Trabalho: a1: A atividade");
});

test("one of each kind: a line for each, in order, and none gets another calendar", async () => {
  const place = await left();
  place.label();
  place.show(1, { kind: "closed" });
  await place.go(2);
  const { execution, engineering, unitOf, say, alter, alterWork, works } = place;
  place.show(1, { kind: "open" });
  place.show(1, { kind: "closed" });
  // The second Work waits for the quota, for its slot, and to know of its branch. The first one has something to save.
  execution.runControl.waits.add(place.openRun()!);
  say(2, { effects: [pending("f1", "branch")] });
  engineering.changeActs.effects.set("f1", { unit: unitOf(2), state: "pending" });
  alterWork(2, { failed: failed("slot") });
  const risk = sampleRisk();
  const episode = { episode: "e1", openedAt: instant(0), lastTriedAt: instant(0) };
  say(1, { episodes: [{ ...episode, cause: risk.cause }] });
  engineering.preservationRisk.episodes.set("e1", { unit: unitOf(1), risk, isOpen: true });
  engineering.changeActs.episodes.set("e1", { unit: unitOf(1), state: "open" });
  place.mend();
  alter(() => ({
    effects: [exhausted("zzzzzzzzzzz1", { type: "admission-label", label: "old" })],
  }));
  await place.give("check");
  await place.rest();
  expect(await place.process().give(place.asked.at(-1)!)).toMatchObject({
    text: expect.stringContaining("a Factory ainda tenta guardar o progresso."),
  });
  say(2, { effects: [{ ...pending("f1", "branch"), lastCheckedAt: instant(9) }] });
  await place.go(4);
  expect(place.kept.replies.get(`1-c${place.asked.length}`)).toEqual({
    kind: "accepted",
    text: [
      "Retirada da label `old`: resolvido.",
      "Pedir a Vaga, de w2: a Factory vai tentar de novo.",
      "PR #7, de w1: fechado sem merge.",
      "Publicação da branch de w2: ainda não: a Factory consultou de novo e ainda não sabe.",
      "O que w1 deixou por guardar: o progresso foi guardado.",
      "A cota do modelo tinha acabado: a Factory vai tentar agora.",
    ].join("\n"),
  });
  const { failures, retryAt } = works()[1]!.work.failed!;
  expect([failures, retryAt! < "2026-12-26T12:00:00.000Z"]).toEqual([3, true]);
  expect(engineering.changeActs.asked).toEqual(["f1", "e1"]);
});

describe("what an agent did, and could not be saved", () => {
  test("it is saved now: the slot is free, and nothing waits for a person", async () => {
    const place = await retained();
    const { check, mend, resources, engineering, unitOf } = place;
    expect(resources.slots.held.size).toBe(1);
    mend();
    expect(await check()).toBe("O que w1 deixou por guardar: o progresso foi guardado.");
    expect(resources.slots.held.size).toBe(0);
    expect(engineering.changeSituation.kept.get(unitOf(1))).toMatchObject({ episodes: [] });
  });

  test("it still cannot, or it was lost", async () => {
    const place = await retained();
    const { check, give, go, say, kept, engineering } = place;
    expect(await check()).toBe(
      `O que w1 deixou por guardar: ainda não: o ambiente não responde. Para aceitar a perda: \`${line} w1 discard\`.`,
    );
    const cause = { code: "sandbox-vanished", text: "o ambiente sumiu" };
    const lost = { at: instant(0), cause, lost: [], dataMissing: true };
    engineering.changeActs.preserveAgain = async () => ({ kind: "accepted" });
    await give("check");
    await go(3);
    expect(await place.process().give(place.asked.at(-1)!)).toMatchObject({
      text: expect.stringContaining("a Factory ainda tenta guardar o progresso."),
    });
    const other = {
      ...lost,
      cause: { code: "delivery-damaged", text: "a entrega veio estragada" },
    };
    say(1, { episodes: [], losses: [lost, other] });
    await go(1);
    expect(kept.replies.get("1-c3")!.text).toBe(
      "O que w1 deixou por guardar: parte do progresso se perdeu: o ambiente sumiu, e a entrega veio estragada.",
    );
  });

  test("the Work goes on without a run: it is the notice that gives it up, and it closes when it is saved", async () => {
    const place = await working();
    const { publish, show, fail, openRun, endRun, go, check, mend } = place;
    publish(false);
    show(1, elsewhere);
    fail();
    endRun(openRun()!, "ended");
    await go(2);
    expect(await check()).toBe(
      `O que w1 deixou por guardar: ainda não: o ambiente não responde. Para aceitar a perda: \`${line} a1 discard\`.\nAinda impede o Trabalho: a1: O trabalho feito pode se perder; O PR #7 foi integrado em outra branch.`,
    );
    mend();
    await place.give("check");
    await place.rest();
    // It is saved now, and the ticket still says that it may be lost.
    expect(await place.advance()).toEqual({ waitSeconds: 1 });
    await go(2);
    expect(place.kept.replies.get("1-c2")!.text).toBe(
      "O que w1 deixou por guardar: o progresso foi guardado.\nAinda impede o Trabalho: O PR #7 foi integrado em outra branch.",
    );
  });

  test("with a newer Work open, both lines still reach the one that is over", async () => {
    const place = await retained();
    place.label();
    await place.go(2);
    expect(place.works().map(({ work }) => work.status)).toEqual(["ended", "active"]);
    expect(await place.check()).toMatch(/^O que w1 deixou por guardar: ainda não/);
    await place.give("w1 discard");
    await place.go(1);
    await place.give("w1 discard 64b23e");
    await place.go(1);
    const last = place.kept.replies.get(`1-c${place.asked.length}`);
    expect(last!.text).toMatch(/O Trabalho w1 não guarda mais nada\.$/);
    await place.go(1);
    // Its slot goes to the other one.
    expect(place.openRun()).toBeDefined();
  });

  test("Engineering did not hear the end yet, or was restored: another identity goes out", async () => {
    const { engineering, unitOf, give, go, calls, epoch, kept } = await retained();
    const { changeActs } = engineering;
    changeActs.episodes.set("e1", { unit: unitOf(1), state: "run-still-open" });
    await give("check");
    await go(1);
    changeActs.episodes.set("e1", { unit: unitOf(1), state: "open" });
    changeActs.epoch = 2;
    epoch.advance();
    await go(3);
    expect(kept.replies.get("1-c2")!.text).toContain("ainda não");
    const sent = calls.filter(({ name }) => name === "changeActs.preserveAgain");
    const ids = sent.map(({ request }) => (request["command"] as { id: string }).id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([ids[0]!.slice(0, 2), ids.at(-1)!.slice(0, 2)]).toEqual(["1-", "2-"]);
  });
});

describe("what the ticket has to get", () => {
  test.for<readonly [Intention, string]>([
    [{ type: "claim", cycle: 1, unit: "u", readAt: instant(0), label }, "Reivindicação de w1"],
    [{ type: "admission-label", label: "a`b" }, "Retirada da label `ab`"],
    [{ type: "close" }, "Fechamento do Ticket"],
    [
      {
        type: "left-at-risk",
        unit: "u",
        cycle: 1,
        pullRequest: 7,
        risk: { cause: { code: "one", text: "one" }, atRisk: [], dataMissing: true },
      },
      "Aviso do que w1 deixou por guardar",
    ],
  ])("refused again: %o", async ([intention, name]) => {
    const place = await working();
    const { alter, first, tracker, unitOf, fail, issue } = place;
    fail();
    const mine = { ...intention, unit: unitOf(1) } as Intention;
    issue.labels.push("ab", "a`b");
    alter(() => ({ effects: [exhausted("zzzzzzzzzzz1", mine, "before")] }));
    tracker.fates.push("refused");
    expect(await first()).toBe(`${name}: ainda não: o GitHub recusou: Resource not accessible.`);
  });

  test("a notice, by its number, and the comment of a cancellation", async () => {
    const place = await working();
    const { tracker, stop, go, check, cancel, alter } = place;
    tracker.fates.push("refused");
    stop(sampleStop("failed"));
    await go(1);
    expect(await check()).toBe(
      "Comentário do Aviso a1: resolvido.\nAinda impede o Trabalho: a1: A atividade `build` parou por um erro que repetir não resolve.",
    );
    tracker.fates.push("answered", "refused");
    await cancel();
    await go(2);
    expect(await check()).toBe("Comentário de cancelamento de w1: resolvido.");
    alter(({ effects }) => ({
      effects: [...effects, exhausted("zzzzzzzzzzz1", { type: "notice" })],
    }));
    expect(await check()).toBe("Comentário de um Aviso: resolvido.");
  });

  /** The last step sent it, and nobody knows whether it is there. */
  const uncertain = async () => {
    const place = await working();
    const { tracker, stop, go, alter, ticket } = place;
    stop(sampleStop("failed"));
    tracker.fates.push("vanished");
    await go(1);
    alter(({ effects }) => ({
      effects: effects.map((one) => ({ ...one, steps: 31, nextAt: null })),
    }));
    const sentAt = ticket().effects[0]!.sending!.sentAt;
    return {
      ...place,
      sentAt,
      notices: () => place.issue.comments.filter(({ body }) => body.includes("factory:notice")),
    };
  };

  test("it may have left: one check before 10 minutes only reads, and one after them sends it", async () => {
    const { first, notices, go } = await uncertain();
    expect(await first()).toBe(
      "Comentário do Aviso a1: ainda não: o GitHub não o confirmou. Ele pode ter saído há pouco: repita o comando daqui a 10 minutos.",
    );
    expect(notices()).toHaveLength(0);
    await go(7);
    expect(await first()).toBe("Comentário do Aviso a1: resolvido.");
    expect(notices()).toHaveLength(1);
  });

  test("two checks in a row, with the first answer lost, write one comment", async () => {
    const { first, notices, go, tracker, give, kept } = await uncertain();
    await go(10);
    tracker.fates.push("lost");
    tracker.hiddenFor = 1;
    expect(await first()).toMatch(/ainda não/);
    await give("check");
    await give("check");
    await go(4);
    // The same step is for both.
    for (const id of ["1-c2", "1-c3"]) expect(kept.replies.get(id)!.text).toMatch(/ainda não/);
    expect(await first()).toBe("Comentário do Aviso a1: resolvido.");
    expect(notices()).toHaveLength(1);
  });

  test("GitHub does not answer: nothing is known, and nothing was sent", async () => {
    const { alter, first, tracker, unitOf } = await working();
    const claim = { type: "claim", cycle: 1, unit: unitOf(1), readAt: instant(0), label } as const;
    alter(() => ({ effects: [exhausted("zzzzzzzzzzz1", claim)] }));
    tracker.refuse = () => ({ kind: "failed", notBefore: null });
    expect(await first()).toBe("Reivindicação de w1: ainda não: o GitHub não o confirmou.");
  });

  test("the ticket left the source: nothing is written there any more", async () => {
    const { ticket } = await working();
    const effect = {
      kind: "effect",
      effect: "zzzzzzzzzzz1",
      name: "O comentário",
    } as const;
    const { observation } = ticket();
    const gone = { ...ticket(), observation: { ...observation, item: { kind: "gone" } as const } };
    expect(effectSaid(gone, effect, instant(0))).toBe(
      "O comentário: não vale mais. O Ticket saiu da fonte da Factory.",
    );
  });
});

describe("a label that GitHub did not let go of, and keeps the ticket out", () => {
  const stuck = async () => {
    const place = await working();
    place.tracker.fates.push("refused");
    await place.cancel();
    await place.go(2);
    place.label();
    await place.go(2);
    return place;
  };
  const waiting = ({ ticket }: Linked) => ticket().evaluation?.waits?.text;

  test("the team reads that it stopped, and what tries again", async () => {
    const place = await stuck();
    expect(waiting(place)).toBe(
      `o GitHub recusou retirar a label do ciclo anterior: Resource not accessible. Para tentar de novo: \`${line} check\``,
    );
    expect(await place.check()).toBe(`Retirada da label \`${label}\`: resolvido.`);
    expect(place.issue.labels).toEqual([]);
    place.label();
    await place.go(2);
    expect(place.works()).toHaveLength(2);
  });

  test("what GitHub says may be a whole sentence", async () => {
    const place = await stuck();
    place.alter(({ effects }) => ({ effects: effects.map((one) => ({ ...one, refusal: "No." })) }));
    place.label();
    await place.go(2);
    expect(waiting(place)).toContain("do ciclo anterior: No. Para tentar");
  });

  test("nobody knows whether it went away: it stopped too", async () => {
    const place = await stuck();
    place.alter(({ effects }) => ({ effects: effects.map((one) => ({ ...one, refusal: null })) }));
    place.label();
    await place.go(2);
    expect(waiting(place)).toMatch(
      /^a Factory não conseguiu confirmar a retirada da label do ciclo anterior\. Para/,
    );
  });

  test("somebody takes it away by hand: only the check finds it out", async () => {
    const place = await stuck();
    place.issue.labels = [];
    await place.go(5);
    expect(place.ticket().effects).toHaveLength(1);
    expect(await place.check()).toBe(`Retirada da label \`${label}\`: resolvido.`);
    expect(place.ticket().effects).toEqual([]);
  });
});

test("a step that stopped: the situation of the Work names this command, and it goes on after it", async () => {
  const place = checking(await linked());
  place.resources.slots.limit = 0;
  place.label();
  await place.go(1);
  const conflict = { ...failed("slot"), code: "conflict", retryAt: null };
  place.alterWork(1, { failed: conflict, slot: null });
  const waitsFor = async () => {
    const work = await place.process().workSituation.read({ unit: place.unitOf(1) });
    return work.kind === "known" ? work.queue?.waitsFor?.text : undefined;
  };
  expect(await waitsFor()).toContain(`só \`${line} check\` tenta de novo`);
  expect(await place.check()).toBe("Pedir a Vaga, de w1: a Factory vai tentar de novo.");
  expect(await waitsFor()).toBe("não há Vaga livre");
});

describe("what the Factory says that stopped, and the line that it gives for it", () => {
  const told = async (place: Linked) => {
    const { steps, effects } = await place.process().steeringFailures.list();
    const names = [...steps.map(({ step }) => step), ...effects.map(({ type }) => type)];
    const closure = await place.create({ mode: "cli" }).recordsClosure.check();
    return { names, items: closure.kind === "pending" ? closure.items : [] };
  };

  test("a slot, and a beginning: both are tried again, and nobody says it any more", async () => {
    const place = checking(await linked());
    const { resources, execution, label: admit, go, check, alterWork } = place;
    resources.slots.limit = 0;
    admit();
    await go(1);
    const conflict = { code: "conflict", retryAt: null };
    alterWork(1, { failed: { ...failed("slot"), ...conflict }, slot: null });
    expect((await told(place)).names).toEqual(["slot"]);
    const { workRuns } = execution;
    const implement = workRuns.implement.bind(workRuns);
    workRuns.implement = async () => ({ kind: "conflict" });
    resources.slots.limit = 1;
    expect(await check()).toBe("Pedir a Vaga, de w1: a Factory vai tentar de novo.");
    expect((await told(place)).names).toEqual(["start-run"]);
    workRuns.implement = implement;
    expect(await check()).toBe("Iniciar a execução, de w1: a Factory vai tentar de novo.");
    expect((await told(place)).names).toEqual([]);
    expect(place.openRun()).toBeDefined();
  });

  test("with the Controller stopped, the line of the closure is taken, and the records wait for what comes of it", async () => {
    const place = await working();
    const { cancel, go, tracker, alter, create, kept, advance } = place;
    tracker.fates.push("refused", "refused");
    await cancel();
    await go(2);
    // GitHub refused one, and nobody knows about the other.
    alter(({ effects: [one, other] }) => ({ effects: [one!, { ...other!, refusal: null }] }));
    const before = await told(place);
    expect(before.names).toHaveLength(2);
    expect(before.items).toHaveLength(1);
    const text = /`factory ticket 'acme\/a#41' (.+)`/.exec(before.items[0]!.action)![1]!;
    const command = { id: "1-c", author: "ana" };
    await create({ mode: "cli" }).give({ command, ticket: "acme/a#41", text });
    const subjects = async () => (await told(place)).items.map(({ subject }) => subject);
    expect(await subjects()).toEqual(["Comando `check` em acme/a#41", before.items[0]!.subject]);
    // Who was refused is tried again too, and says no again.
    tracker.fates.push("refused", "refused");
    await advance();
    expect(await subjects()).toHaveLength(3);
    await go(4);
    expect(kept.replies.get("1-c")!.text.match(/o GitHub recusou/g)).toHaveLength(2);
    expect(await told(place)).toMatchObject({ items: [], names: before.names });
  });
});

test("a step of a Work that is being canceled: nobody takes it again", async () => {
  const { alterWork, execution, cancel, go, check } = await working();
  alterWork(1, { failed: failed("slot") });
  execution.runControl.setLevel = async () => ({ kind: "withheld" });
  await cancel();
  await go(1);
  expect(await check()).toBe("Nada parado neste Ticket.");
});

test.for([
  [{ kind: "open" }, "aberto"],
  [{ kind: "closed" }, "fechado sem merge"],
  [merged, "integrado, e w1 conta como entregue"],
  [elsewhere, "integrado em `release/2.x`. Não conta como entrega"],
  [undetermined, "ainda não: foi integrado, e a Factory não sabe em que branch"],
  [inconclusive, "ainda não: o GitHub não respondeu"],
] as const)("the pull request of a canceled Work: %o", async ([integration, text]) => {
  const place = await left();
  place.show(1, integration);
  expect(await place.check()).toBe(`PR #7, de w1: ${text}.`);
  const isDelivered = integration === merged;
  expect(place.ticket().delivered !== null).toBe(isDelivered);
});

test.for([
  ["branch", "Publicação da branch", "resolvido", "a Factory consultou de novo e ainda não sabe"],
  ["pull-request", "Publicação do PR", "resolvido", "a Factory consultou de novo e ainda não sabe"],
  ["integration", "Integração do PR", "resolvido", "a Factory consultou de novo e ainda não sabe"],
  [
    "comment",
    "Comentário do PR",
    "a Factory voltou a tentar",
    "a Factory tentou de novo e não conseguiu",
  ],
] as const)("what Engineering does not know: %s", async ([type, name, over, not]) => {
  const { say, check, engineering, unitOf, go, kept } = await working();
  const { changeActs } = engineering;
  const unit = unitOf(1);
  say(1, { effects: [pending("f1", type)] });
  changeActs.effects.set("f1", { unit, state: "pending" });
  const ask = changeActs.checkAgain.bind(changeActs);
  // The reading takes its time.
  expect(await check(3)).toBeUndefined();
  say(1, { effects: [{ ...pending("f1", type), lastCheckedAt: instant(5) }] });
  await go(3);
  expect(kept.replies.get("1-c1")!.text).toBe(`${name} de w1: ainda não: ${not}.`);
  // It was known before the request got there.
  changeActs.effects.set("f1", { unit, state: "settled" });
  changeActs.checkAgain = async (request) => {
    say(1, { effects: [] });
    return ask(request);
  };
  expect(await check()).toBe(`${name} de w1: ${over}.`);
});

describe("the quota of the model", () => {
  test("it came back just before, and a run that waits for nothing says nothing", async () => {
    const { works, alterWork, check } = await working();
    const { currentRun } = works()[0]!.work;
    const seen = { ...currentRun!.seen, doing: "waits-quota", until: instant(1) } as const;
    alterWork(1, { currentRun: { ...currentRun!, seen } });
    expect(await check()).toBe("A cota do modelo tinha acabado: a Factory vai tentar agora.");
    expect(await check()).toBe("Nada parado neste Ticket.");
  });
});

describe("while the Installation stops", () => {
  test("only what an agent did is tried, and the team reads that there is more", async () => {
    const place = await retained(true);
    const { operatingCondition, check, alter, mend, calls } = place;
    alter(() => ({ effects: [exhausted("zzzzzzzzzzz1", { type: "close" })] }));
    operatingCondition.isStopping = true;
    mend();
    const before = calls.length;
    expect(await check()).toBe(
      "O que w1 deixou por guardar: o progresso foi guardado.\nA Instalação está parando: até a partida, a Factory só tenta guardar o que ficou de uma execução que já acabou. Para o resto, repita o comando depois.",
    );
    const acts = calls.slice(before).filter((call) => !place.isReading(call));
    expect(acts.map(({ name }) => name)).not.toContain("tracker.send");
    expect(place.ticket().effects).toMatchObject([{ nextAt: null }]);
    expect(place.resources.slots.held.size).toBe(0);
  });

  test("one that was given before goes on after the next start", async () => {
    const { operatingCondition, unitOf, alter, give, go, kept, process, asked } = await working();
    const claim = { type: "claim", cycle: 1, unit: unitOf(1), readAt: instant(0), label } as const;
    alter(() => ({ effects: [exhausted("zzzzzzzzzzz1", claim)] }));
    expect(await give("check")).toEqual({
      kind: "pending",
      text: "`check`: a Factory ainda não terminou de cumprir o comando. O resultado aparece na consulta deste Ticket.",
    });
    const [object] = process()
      .objects()
      .filter((each) => each.startsWith("command/"));
    await process().plan(object!).due[0]!.run(new AbortController().signal);
    expect(await process().give(asked[0]!)).toMatchObject({
      text: expect.stringContaining("a Factory ainda espera o GitHub."),
    });
    operatingCondition.isStopping = true;
    await go(1);
    expect(await process().give(asked[0]!)).toMatchObject({
      text: expect.stringContaining("a Factory ainda espera o Controlador ser iniciado."),
    });
    operatingCondition.isStopping = false;
    await go(4);
    expect(kept.replies.get("1-c1")!.text).toBe("Reivindicação de w1: resolvido.");
  });

  test("what may be lost is given up, and what another notice says is not taken", async () => {
    const place = await working();
    const { fail, go, operatingCondition, give, kept, resources, stop } = place;
    fail();
    stop(sampleStop("failed"));
    await go(1);
    operatingCondition.isStopping = true;
    for (const text of ["a2 discard", "a2 resume", "cancel", "limit minutes 0"])
      expect(await give(text)).toEqual({ kind: "not-now" });
    await give("a1 discard");
    await go(1);
    await give("a1 discard 64b23e");
    await go(5);
    expect(kept.replies.get(`1-c${place.asked.length}`)).toMatchObject({ kind: "accepted" });
    expect(resources.slots.held.size).toBe(0);
  });
});

describe("what nobody can read", () => {
  test("the record of a Work of the ticket: nothing is recorded", async () => {
    const { kept, give, unitOf, ticket, label, go } = await retained();
    label();
    await go(2);
    kept.damaged.add(`work/${unitOf(1)}`);
    expect(await give("check")).toEqual({ kind: "unreadable" });
    expect(ticket().commands).toEqual([]);
  });

  test("the one of another module, of a Work that goes on: nobody waits for what cannot be known", async () => {
    const unread = "Registros de w1: ainda não: a Factory não consegue lê-los.";
    const { engineering, unitOf, check, go } = await working();
    engineering.changeSituation.kept.set(unitOf(1), "unreadable");
    await go(2);
    expect(await check()).toBe(unread);
    const other = await working();
    other.execution.runSituation.kept.set(other.openRun()!, "unreadable");
    await other.go(2);
    expect(await other.check()).toBe(unread);
    // Nobody reads it any more.
    await other.cancel();
    await other.go(2);
    expect(await other.check()).toBe("Nada parado neste Ticket.");
  });

  test("the one of Engineering: the others go on, and it waits only if it was already asked", async () => {
    const place = await retained();
    const { engineering, unitOf, check, give, go, kept } = place;
    const known = engineering.changeSituation.kept;
    const change = known.get(unitOf(1))!;
    known.set(unitOf(1), "unreadable");
    expect(await check()).toBe("Registros de w1: ainda não: a Factory não consegue lê-los.");
    known.set(unitOf(1), change);
    engineering.changeActs.preserveAgain = async () => {
      known.set(unitOf(1), "unreadable");
      return { kind: "accepted" };
    };
    await give("check");
    await go(3);
    expect(kept.replies.has("1-c3")).toBe(false);
    known.set(unitOf(1), { ...(change as Change), episodes: [] });
    await go(1);
    expect(kept.replies.get("1-c3")!.text).toMatch(/foi guardado\.$/);
  });
});

test("the Controller stops while somebody answers: the next one goes on from there", async () => {
  const place = await left();
  const { execution, engineering, give, process, restart, go, kept, unitOf, say } = place;
  place.label();
  place.show(1, { kind: "closed" });
  await go(2);
  say(1, { effects: [pending("f1", "branch")] });
  engineering.changeActs.effects.set("f1", { unit: unitOf(1), state: "settled" });
  await give("check");
  const places: readonly [of: object, name: string][] = [
    [engineering.changeSituation, "read"],
    [engineering.pullRequestIntegration, "read"],
    [execution.runControl, "retryQuota"],
    [engineering.changeActs, "checkAgain"],
  ];
  for (const [of, name] of places) {
    const real = (of as Record<string, unknown>)[name];
    const mine = process();
    const stop = () => {
      mine.stopping.abort();
      return new Promise<never>(() => {});
    };
    Object.assign(of, { [name]: stop });
    const [object] = mine.objects().filter((each) => each.startsWith("command/"));
    await mine.plan(object!).due[0]!.run(mine.stopping.signal);
    Object.assign(of, { [name]: real });
    expect(kept.replies.has(`1-c${place.asked.length}`)).toBe(false);
    restart();
  }
  say(1, { effects: [] });
  await go(4);
  expect(kept.replies.get(`1-c${place.asked.length}`)!.text).toBe(
    "PR #7, de w1: fechado sem merge.\nPublicação da branch de w1: resolvido.",
  );
});
