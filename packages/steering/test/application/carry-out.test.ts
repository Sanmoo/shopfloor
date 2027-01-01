import { sampleChange } from "@factory/engineering/api-test/change-situation";
import type { ChangeSituation } from "@factory/engineering/api/change-situation";
import { sampleStop } from "@factory/execution/api-test/run-events";
import type { Stop, StopCode } from "@factory/execution/api/types";
import { describe, expect, test } from "vitest";
import { over } from "../runs.ts";
import { elsewhere, type Linked, linked } from "./linked.ts";

const stopBy = (code: StopCode, ...others: readonly StopCode[]): Stop => ({
  ...sampleStop(code),
  causes: [code, ...others].flatMap((each) => sampleStop(each).causes),
});
type Change = Extract<Awaited<ReturnType<ChangeSituation["read"]>>, { readonly kind: "known" }>;
const instant = (minute: number) => `2026-12-26T09:${String(minute).padStart(2, "0")}:00.000Z`;

/** What the loop is about to do for the only command that others have to carry out. */
function nextOf({ process }: Pick<Linked, "process">) {
  const mine = process();
  const [object] = mine.objects().filter((each) => each.startsWith("command/"));
  const [operation] = mine.plan(object!).due;
  return {
    mark: operation!.mark,
    run: () => operation!.run(mine.stopping.signal),
    stop: () => mine.stopping.abort(),
  };
}

/** The Work `w1`, whose run stopped, and the ticket says so. `change`: what Engineering says of the unit. */
async function stopped(stop: Stop, change: Partial<Change> = {}) {
  const place = await linked();
  place.label();
  await place.go(2);
  const { engineering, execution, kept, works } = place;
  const { unit } = works()[0]!;
  /** From now on. */
  const say = (now: Partial<Change>) =>
    void engineering.changeSituation.kept.set(unit, {
      ...sampleChange({ pullRequest: null, publishedVersion: null }),
      ...now,
    });
  say(change);
  place.stop(stop);
  await place.go(1);
  const replyTo = (number: number) => kept.replies.get(`1-c${number}`);
  return {
    ...place,
    unit,
    stopActs: execution.stopActs,
    changeActs: engineering.changeActs,
    work: () => works()[0]!.work,
    replyTo,
    /** What came of the last command after so many minutes, and the one in which the loop says it. */
    after: async (minutes: number) => {
      await place.go(minutes + 1);
      return replyTo(place.asked.length);
    },
    say,
  };
}
const pendingFor = (text: string, wait: string) => ({
  kind: "pending",
  text: `\`${text}\`: ${wait}. O resultado aparece na consulta deste Ticket.`,
});
const notYet = "a Factory ainda não terminou de cumprir o comando";
const superseded = {
  kind: "refused",
  code: "ref-superseded",
  text: "a1 não vale mais: aquela execução terminou.",
  next: null,
};

describe("what the team reads of what Execution did", () => {
  test.for<readonly [readonly [StopCode, ...StopCode[]], command: string, did: string]>([
    [["attempts-exhausted"], "a1 resume", "mais uma tentativa"],
    [["queue-exhausted"], "a1 resume", "fila de modelos recomeçada"],
    [["internal-failure"], "a1 resume", "a Factory vai verificar de novo"],
    [
      ["queue-exhausted", "attempts-exhausted"],
      "a1 resume",
      "fila de modelos recomeçada; mais uma tentativa",
    ],
    [
      ["time-exhausted"],
      "a1 resume cost 20 minutes 120",
      "limite de tempo de 90 para 120 minutos; limite de custo de US$ 12,50 para US$ 20,00",
    ],
  ])("%o", async ([codes, command, did]) => {
    const { give, after, notices, stops } = await following(...codes);
    expect(await give(command)).toEqual(pendingFor(command, notYet));
    expect(await after(1)).toEqual({
      kind: "accepted",
      text: `a1 resolvido: ${did}. Estado: em execução.`,
    });
    expect([stops(), notices().open]).toEqual([[], []]);
  });

  async function following(...codes: readonly [StopCode, ...StopCode[]]) {
    const place = await stopped(stopBy(...codes));
    return {
      ...place,
      notices: () => place.ticket().notices,
      titles: () => place.issue.comments.filter(({ body }) => body.includes("factory:notice:")),
    };
  }

  test("a limit that was fixed before is enough, and nothing else is said", async () => {
    const { give, after, stops } = await following("time-exhausted");
    await give("a1 limit minutes 120");
    expect(await after(1)).toEqual({
      kind: "accepted",
      text: "O limite de tempo desta atividade foi de 90 para 120 minutos. Para continuar: `factory ticket 'acme/a#41' a1 resume`.",
    });
    expect(stops()).toMatchObject([{ causes: [{ limits: { minutes: 120 } }] }]);
    await give("a1 resume");
    expect(await after(1)).toEqual({
      kind: "accepted",
      text: "a1 resolvido. Estado: em execução.",
    });
  });

  test("a limit that Execution took, and still did not tell: the next command counts with it", async () => {
    const { give, after, stopActs } = await following("time-exhausted");
    stopActs.setLimit = async () => ({ kind: "done", remaining: ["time-exhausted"] });
    await give("a1 limit minutes 120");
    await after(1);
    expect(await give("a1 resume")).toMatchObject({ kind: "pending" });
  });

  test("a limit that is still too low, and one that comes after the stop is over", async () => {
    const { give, after, resolve, rest, replyTo } = await following("time-exhausted");
    await give("a1 limit minutes 10");
    expect(await after(1)).toMatchObject({
      text: "O limite de tempo desta atividade foi de 90 para 10 minutos. Para continuar: `factory ticket 'acme/a#41' a1 resume minutes <n>`.",
    });
    await give("a1 limit minutes 95");
    resolve(sampleStop("time-exhausted").stop);
    await rest();
    expect(replyTo(2)!.text).toBe(
      "a1 já tinha se resolvido quando o comando chegou, e o limite não mudou.",
    );
  });

  test("two people at the same time: one more attempt, and not two", async () => {
    const { give, after, replyTo, stopActs, openRun } = await following("attempts-exhausted");
    await give("a1 resume");
    await give("a1 resume");
    expect(await after(2)).toEqual({
      kind: "accepted",
      text: "a1 já tinha se resolvido quando o comando chegou. Estado: em execução.",
    });
    expect(replyTo(1)!.text).toContain("mais uma tentativa");
    expect(stopActs.runs.get(openRun()!)!.limits.attempts).toBe(4);
  });

  test("what the cause needs may have been done by somebody else: the rest still is", async () => {
    const place = await following("queue-exhausted", "attempts-exhausted");
    const { give, after, stopActs, openRun } = place;
    await give("a1 resume");
    // The queue changed in the Definition.
    const [stop] = place.stops();
    stopActs.runs.get(openRun()!)!.stops.set(stop!.stop, ["attempts-exhausted"]);
    expect(await after(1)).toMatchObject({
      text: "a1 resolvido: mais uma tentativa. Estado: em execução.",
    });
  });

  test("something else still holds the Work", async () => {
    const { give, after, stop } = await following("access-blocked");
    await give("interrupt");
    stop(sampleStop("process-unreadable"));
    await give("a1 resume");
    expect(await after(1)).toEqual({
      kind: "accepted",
      text: "a1 resolvido: a Factory vai verificar de novo. Ainda impede o Trabalho: ele está interrompido (`factory ticket 'acme/a#41' resume`); a2: A Factory não consegue ler os registros deste Trabalho.",
    });
  });

  test("another cause came to the same stop meanwhile: the notice goes on", async () => {
    const { give, after, stop, rest, stopActs, notices } = await following("failed");
    stopActs.grantAttempt = async () => {
      stop({ ...stopBy("output-invalid"), stop: sampleStop("failed").stop });
      await rest();
      return { kind: "done", remaining: ["output-invalid"] };
    };
    await give("a1 resume");
    expect(await after(2)).toMatchObject({
      text: "a1 continua aberto, por outra causa. O que mudou: mais uma tentativa. Ainda impede o Trabalho: a1: A atividade `build` parou por um erro que repetir não resolve.",
    });
    expect(notices().open).toMatchObject([{ number: 1 }]);
  });

  test("the run ended: nothing goes on, and what had changed is said", async () => {
    const { give, after, stopActs, work } = await following("time-exhausted");
    // Before its last event comes.
    stopActs.proceed = async () => ({ kind: "final", ...over, outcome: "ended" });
    await give("a1 resume minutes 120");
    expect(await after(1)).toEqual({
      ...superseded,
      text: "a1 não vale mais: aquela execução terminou. O que já mudou: limite de tempo de 90 para 120 minutos.",
    });
    expect(work().runs[0]).toMatchObject({ over: { outcome: "ended" }, ending: null });
  });

  test("somebody took the time away meanwhile", async () => {
    const { give, after, stopActs } = await following("time-exhausted");
    const proceed = stopActs.proceed.bind(stopActs);
    let lacking: "occurrence-time" | "reserve-time" = "occurrence-time";
    stopActs.proceed = async () => ({ kind: "no-balance", lacking: [lacking] });
    await give("a1 resume minutes 120");
    expect(await after(1)).toMatchObject({
      code: "no-balance",
      text: "Falta saldo de tempo: usou 90 de 120 minutos. Use `factory ticket 'acme/a#41' a1 resume minutes <n>`, com um número maior que 90. O que já mudou: limite de tempo de 90 para 120 minutos.",
      next: "factory ticket 'acme/a#41' a1 resume minutes <n>",
    });
    lacking = "reserve-time";
    await give("a1 resume");
    expect(await after(1)).toMatchObject({
      code: "no-balance",
      next: "factory ticket 'acme/a#41' limit minutes <n>",
    });
    stopActs.proceed = proceed;
  });

  test("the whole Work has another limit: the run hears it before it is told to go on", async () => {
    const { give, after, calls, execution } = await following("reserve-exhausted");
    const set = execution.runReserve.set.bind(execution.runReserve);
    execution.runReserve.set = async () => ({ kind: "withheld" });
    await give("a1 resume minutes 300");
    expect(await after(2)).toBeUndefined();
    expect(calls.map(({ name }) => name)).not.toContain("stopActs.proceed");
    execution.runReserve.set = set;
    expect(await after(2)).toEqual({
      kind: "accepted",
      text: "a1 resolvido: limite total de tempo de 180 para 300 minutos. Estado: em execução.",
    });
  });

  test("before another run, the limit of the whole Work is enough: it is done at once, also without a Controller", async () => {
    const { give, go, endRun, openRun, create, execution, notices, titles } =
      await following("failed");
    await give("limit minutes 1");
    endRun(openRun()!, "ended");
    await go(2);
    expect(notices().open).toMatchObject([{ number: 2, about: { key: "limit" } }]);
    // A refusal leaves it as it is.
    expect(await give("a2 resume minutes 1")).toMatchObject({ code: "no-balance" });
    expect(notices().open).toHaveLength(1);
    const request = {
      command: { id: "1-cli", author: "ana" },
      ticket: "acme/a#41",
      text: "a2 resume minutes 900",
    };
    expect(await create({ mode: "cli" }).give(request)).toEqual({
      kind: "accepted",
      text: "a2 resolvido: limite total de tempo de 1 para 900 minutos. Estado: na fila.",
    });
    expect(notices()).toMatchObject({ open: [], closed: [{}, { number: 2, how: "resolved" }] });
    await go(2);
    expect(execution.workRuns.runs.size).toBe(2);
    expect(titles()).toHaveLength(2);
  });

  test("the run stopped again because of the limit, before anybody read that it had gone on: it is another notice", async () => {
    const { give, go, after, resolve, stop, notices, titles } =
      await following("reserve-exhausted");
    await give("a1 resume minutes 300");
    await go(1);
    resolve(sampleStop("reserve-exhausted").stop);
    stop({ ...stopBy("reserve-exhausted"), stop: "another" });
    expect(await after(1)).toMatchObject({
      text: "a1 resolvido: limite total de tempo de 180 para 300 minutos. Estado: parado, espera uma pessoa.",
    });
    expect(notices()).toMatchObject({ open: [{ number: 2 }], closed: [{ how: "resolved" }] });
    expect(titles()).toHaveLength(2);
  });

  test("the Installation is stopping: the same act goes out after the next start", async () => {
    const { give, after, stopActs, operatingCondition, asked, restart, process } =
      await following("attempts-exhausted");
    await give("a1 resume");
    operatingCondition.isStopping = true;
    stopActs.isStopping = true;
    expect(await after(2)).toBeUndefined();
    expect(await process().give(asked[0]!)).toEqual(
      pendingFor("a1 resume", "a Factory ainda espera o Controlador ser iniciado"),
    );
    operatingCondition.isStopping = false;
    stopActs.isStopping = false;
    restart();
    expect(await after(1)).toMatchObject({ kind: "accepted" });
  });

  test("somebody else resolved it, between what Execution answered and its record", async () => {
    const { give, after, stopActs, resolve, rest } = await following("time-exhausted");
    stopActs.proceed = async () => {
      resolve(sampleStop("time-exhausted").stop);
      await rest();
      return { kind: "no-balance", lacking: ["occurrence-time"] };
    };
    await give("a1 resume minutes 120");
    expect(await after(1)).toMatchObject({
      code: "ref-superseded",
      text: "a1 não vale mais: o problema mudou. O que já mudou: limite de tempo de 90 para 120 minutos.",
    });
  });

  test("a limit of one activity does not change what stopped another one", async () => {
    const { give, go, stop, work } = await following("time-exhausted");
    stop(sampleStop("reserve-exhausted"));
    await go(1);
    await give("a1 limit minutes 120");
    await go(2);
    const limitsOf = ({ stops }: ReturnType<typeof work>["runs"][number]) =>
      stops.map(({ stop: { causes } }) => causes[0]!.limits!.minutes);
    expect(work().runs.map(limitsOf)).toEqual([[120, 90]]);
  });

  test("a defect holds only its command, and the same one goes on later", async () => {
    const place = await following("time-exhausted");
    const { give, after, stopActs, replyTo } = place;
    const proceed = stopActs.proceed.bind(stopActs);
    stopActs.proceed = async () => ({ kind: "conflict" });
    await give("a1 resume minutes 120");
    await nextOf(place).run();
    await expect(nextOf(place).run()).rejects.toThrow(
      "Execution did not take proceed of the command 1-c1: conflict",
    );
    expect(await give("limit cost 50")).toMatchObject({ kind: "accepted" });
    stopActs.proceed = proceed;
    await after(2);
    expect(replyTo(1)).toMatchObject({ kind: "accepted" });
  });
});

describe("the work that may be lost", () => {
  const cause = { code: "sandbox-silent", text: "o ambiente não responde" };
  const episode = (lastTriedAt: string) => ({
    episode: "e1",
    openedAt: instant(0),
    cause,
    lastTriedAt,
  });
  const loss = {
    at: instant(9),
    cause: { code: "sandbox-vanished", text: "o ambiente sumiu" },
    lost: [],
    dataMissing: true,
  };
  const stashLost = { code: "stash-lost", text: "o stash do Builder não foi guardado" };
  const earlier = { ...loss, cause: { code: "discarded", text: "o time aceitou a perda" } };
  const risky = (id: string | null = "e1") => {
    const sample = stopBy("not-preserved");
    const known = sample.causes[0]!;
    const { risk } = known.details as Extract<typeof known.details, { kind: "risk" }>;
    const details = { kind: "risk", risk: { ...risk, episode: id } } as const;
    return stopped(
      { ...sample, causes: [{ ...known, details }] },
      { episodes: id ? [episode(instant(1))] : [] },
    );
  };
  const still = {
    kind: "refused",
    code: "still-at-risk",
    text: "A Factory tentou guardar o progresso de novo e não conseguiu: o ambiente não responde. a1 continua aberto.",
    next: null,
  };
  const { stop } = sampleStop("not-preserved");

  test("with its run stopped: only the end of another try says what came of it", async () => {
    const { give, after, say, replyTo, process, asked } = await risky();
    await give("a1 resume");
    expect(await after(20)).toBeUndefined();
    expect(await process().give(asked[0]!)).toEqual(
      pendingFor("a1 resume", "a Factory ainda tenta guardar o progresso"),
    );
    // The clock went back: it is another instant, and not a greater one.
    say({ episodes: [episode(instant(0))] });
    expect(await after(1)).toEqual(still);

    await give("a1 resume");
    await after(1);
    expect(replyTo(2)).toBeUndefined();
  });

  test.for([
    ["saved", [earlier], "o progresso foi guardado"],
    [
      "gone, with a stash",
      [earlier, loss, { ...loss, cause: stashLost }],
      "parte do progresso se perdeu: o ambiente sumiu, e o stash do Builder não foi guardado",
    ],
  ] as const)("with its run stopped: it is %s", async ([, losses, said]) => {
    const { give, after, say, resolve } = await risky();
    // One of before, which is not of this try.
    say({ episodes: [episode(instant(1))], losses: [earlier] });
    await give("a1 resume");
    await after(1);
    say({ episodes: [], losses });
    // Execution did not hear it yet.
    expect(await after(1)).toBeUndefined();
    resolve(stop);
    expect(await after(1)).toEqual({
      kind: "accepted",
      text: `a1 resolvido: ${said}. Estado: em execução.`,
    });
  });

  test("it was gone before somebody looked: Execution still did not hear it, and nobody says that it was saved", async () => {
    const { give, after, say, resolve } = await risky();
    say({ episodes: [], losses: [earlier, { ...loss, at: "2026-12-26T23:00:00.000Z" }] });
    await give("a1 resume");
    await after(1);
    resolve(stop);
    expect(await after(1)).toMatchObject({
      text: "a1 resolvido: parte do progresso se perdeu: o ambiente sumiu. Estado: em execução.",
    });
  });

  test("it is lost while somebody looks: what was read before is not what came of it", async () => {
    const { give, after, say, resolve, rest, engineering } = await risky(null);
    await give("a1 resume");
    await after(1);
    const { changeSituation } = engineering;
    const read = changeSituation.read.bind(changeSituation);
    engineering.changeSituation.read = async (request) => {
      const answer = await read(request);
      engineering.changeSituation.read = read;
      say({ episodes: [], losses: [loss] });
      resolve(stop);
      await rest();
      return answer;
    };
    expect(await after(2)).toMatchObject({
      text: "a1 resolvido: parte do progresso se perdeu: o ambiente sumiu. Estado: em execução.",
    });
  });

  test("Execution knows that the sandbox is gone before Engineering says what went with it", async () => {
    const { give, after, say, resolve } = await risky();
    await give("a1 resume");
    await after(1);
    resolve(stop);
    expect(await after(2)).toBeUndefined();
    say({ episodes: [], losses: [loss] });
    expect(await after(1)).toMatchObject({
      text: "a1 resolvido: parte do progresso se perdeu: o ambiente sumiu. Estado: em execução.",
    });
  });

  test("Execution goes on, and Engineering never says what became of the work: nobody says that it was saved", async () => {
    const { give, after, resolve } = await risky();
    await give("a1 resume");
    await after(1);
    resolve(stop);
    expect(await after(26)).toBeUndefined();
    expect(await after(4)).toMatchObject({
      text: "a1 resolvido: a Factory vai verificar de novo. Estado: em execução.",
    });
  });

  test("its sandbox is gone, and Execution has nothing to ask about it: nobody says that it was saved", async () => {
    const { give, after, stopActs, resolve } = await risky();
    stopActs.checkAgain = async () => {
      resolve(stop);
      return { kind: "done", remaining: [] };
    };
    await give("a1 resume");
    expect(await after(1)).toMatchObject({
      text: "a1 resolvido: a Factory vai verificar de novo. Estado: em execução.",
    });
  });

  test("what was known for the task before it is not what is known for this one", async () => {
    const pending = {
      effect: "f1",
      type: "branch",
      since: instant(0),
      nextAt: null,
      lastCheckedAt: null,
    } as const;
    const episodes = [episode(instant(1))];
    const both = stopBy("native-unresolved", "not-preserved");
    const place = await stopped(both, { effects: [pending], episodes });
    place.changeActs.effects.set("f1", { unit: place.unit, state: "pending" });
    await place.give("a1 resume");
    await place.after(1);
    place.say({ episodes });
    expect(await place.after(1)).toBeUndefined();
    expect(place.calls.map(({ name }) => name)).toContain("stopActs.checkAgain");
  });

  test("nobody opened an episode: half an hour is enough to know that it was not saved", async () => {
    const { give, after } = await risky(null);
    await give("a1 resume");
    expect(await after(28)).toBeUndefined();
    expect(await after(2)).toEqual(still);
  });

  test("nobody had opened an episode, and the try opens one", async () => {
    const { give, after, say } = await risky(null);
    await give("a1 resume");
    await after(1);
    say({ episodes: [episode(instant(3))] });
    expect(await after(1)).toMatchObject({ code: "still-at-risk" });
  });

  test("its run ended meanwhile", async () => {
    const { give, after, endRun, openRun } = await risky();
    await give("a1 resume");
    await after(1);
    endRun(openRun()!, "ended");
    expect(await after(1)).toEqual(superseded);
  });

  /** After the notice. */
  const late = { ...loss, at: "2026-12-26T23:00:00.000Z" };
  const overBefore = [
    ["saved", [], "o progresso foi guardado"],
    ["lost", [late], "parte do progresso se perdeu: o ambiente sumiu"],
  ] as const;

  test.for(overBefore)("it was %s before the command got there", async ([, losses, said]) => {
    const { give, after, resolve, say } = await risky();
    await give("a1 resume");
    resolve(stop);
    say({ episodes: [], losses });
    expect(await after(2)).toMatchObject({
      text: `a1 resolvido: ${said}. Estado: em execução.`,
    });
  });

  test.for(overBefore)(
    "it was %s, and the ticket could not say so yet: nobody could read Engineering",
    async ([, losses, said]) => {
      const { give, after, resolve, rest, say, engineering, changeActs, unit } = await risky();
      engineering.changeSituation.kept.set(unit, "unreadable");
      changeActs.episodes.set("e1", { unit, state: "closed" });
      resolve(stop);
      await rest();
      await give("a1 resume");
      say({ episodes: [], losses });
      expect(await after(3)).toMatchObject({ text: `a1 resolvido: ${said}. Estado: em execução.` });
    },
  );

  test("while the Installation stops, this is the only command that is taken", async () => {
    const place = await risky();
    const { give, after, resolve, say, operatingCondition, stopActs, asked, process, ticket } =
      place;
    operatingCondition.isStopping = true;
    stopActs.isStopping = true;
    expect(await give("a1 limit cost 30")).toEqual({ kind: "not-now" });
    expect(await give("a2 resume")).toEqual({ kind: "not-now" });
    expect(await give("a1 resume")).toMatchObject({ kind: "pending" });
    // Without waiting for the loop.
    expect(ticket().commands).toMatchObject([{ answer: { kind: "errand" } }]);
    await after(1);
    say({});
    resolve(stop);
    await after(2);
    expect(await process().give(asked.at(-1)!)).toEqual({
      kind: "accepted",
      text: "a1 resolvido: o progresso foi guardado. Estado: em execução.",
    });
  });

  test("while the Installation stops, another notice does not take it", async () => {
    const { give, operatingCondition } = await stopped(stopBy("failed"));
    operatingCondition.isStopping = true;
    expect(await give("a1 resume")).toEqual({ kind: "not-now" });
  });

  /** The Work goes on after its run: the pull request went to another branch. */
  async function retained() {
    const place = await linked();
    const { engineering, resources, works } = place;
    place.label();
    await place.go(2);
    place.publish(false);
    place.show(1, elsewhere);
    const run = place.openRun()!;
    const { unit } = works()[0]!;
    const allocation = place.inUse.get(run)!;
    place.inUse.delete(run);
    const change = () => engineering.changeSituation.kept.get(unit) as Change;
    const say = (next: Partial<Change>) =>
      void engineering.changeSituation.kept.set(unit, { ...change(), ...next });
    say({ episodes: [episode(instant(1))] });
    const risk = { safePoint: null, atRisk: [], dataMissing: true, cause, discardable: true };
    engineering.preservationRisk.episodes.set("e1", { unit, risk, isOpen: true });
    engineering.changeActs.episodes.set("e1", { unit, state: "open" });
    place.endRun(run, "ended", { allocation, episode: "e1", cause });
    await place.go(1);
    return {
      ...place,
      slots: resources.slots,
      allocation,
      say,
      changeActs: engineering.changeActs,
    };
  }
  const waitsNothing = "Ainda impede o Trabalho: O PR #7 foi integrado em outra branch.";

  test("after the run: the sandbox goes on until it is saved, and its slot is free after that", async () => {
    const { give, go, kept, say, changeActs, slots, allocation, calls } = await retained();
    expect(calls.filter(({ name }) => name === "slots.end")).toMatchObject([
      { request: { id: allocation } },
    ]);
    expect(await slots.read({ id: allocation })).toEqual({ kind: "ending" });
    await give("a1 resume");
    await go(1);
    expect(changeActs.asked).toEqual(["e1"]);
    expect(kept.replies.size).toBe(0);
    say({ episodes: [] });
    slots.held.delete(allocation);
    await go(1);
    expect(kept.replies.get("1-c1")).toEqual({
      kind: "accepted",
      text: `a1 resolvido: o progresso foi guardado. ${waitsNothing}`,
    });
    expect(await slots.read({ id: allocation })).toEqual({ kind: "ended" });
  });

  test("after the run: another try fails", async () => {
    const { give, go, kept, say } = await retained();
    await give("a1 resume");
    await go(1);
    say({ episodes: [episode(instant(2))] });
    await go(1);
    expect(kept.replies.get("1-c1")).toEqual(still);
  });

  test.for(overBefore)(
    "after the run: it was %s before the command got there",
    async ([, losses, said]) => {
      const { give, go, kept, say, changeActs } = await retained();
      await give("a1 resume");
      changeActs.episodes.set("e1", { unit: kept.units[0]!, state: "closed" });
      say({ episodes: [], losses });
      await go(2);
      expect(kept.replies.get("1-c1")!.text).toBe(`a1 resolvido: ${said}. ${waitsNothing}`);
    },
  );

  test("Engineering did not hear the end of the run yet, or was restored: another identity goes out", async () => {
    const { give, go, changeActs, calls, epoch, kept } = await retained();
    changeActs.episodes.set("e1", { unit: kept.units[0]!, state: "run-still-open" });
    await give("a1 resume");
    await go(1);
    changeActs.episodes.set("e1", { unit: kept.units[0]!, state: "open" });
    changeActs.epoch = 2;
    epoch.advance();
    await go(2);
    expect(changeActs.asked).toEqual(["e1"]);
    const sent = calls.filter(({ name }) => name === "changeActs.preserveAgain");
    const ids = sent.map(({ request }) => (request["command"] as { id: string }).id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toMatch(/^1-/);
    expect(ids.at(-1)).toMatch(/^2-/);
    expect(sent[0]!.request["command"]).toMatchObject({ author: "ana" });
  });
});

describe("a publication that nobody knows whether it got there", () => {
  const pending = (lastCheckedAt: string | null) => ({
    effect: "f1",
    type: "pull-request" as const,
    since: instant(0),
    nextAt: null,
    lastCheckedAt,
  });
  const others = [
    { ...pending(null), effect: "f0", type: "branch" as const },
    { ...pending(null), effect: "f2", type: "comment" as const },
  ];
  const uncertain = async () => {
    const effects = [others[0]!, pending(null), others[1]!];
    const place = await stopped(stopBy("native-unresolved"), { effects });
    place.changeActs.effects.set("f1", { unit: place.unit, state: "pending" });
    return place;
  };
  const { stop } = sampleStop("native-unresolved");

  test("Engineering looks once more, and knows: it goes on when Execution hears it", async () => {
    const { give, after, say, resolve, changeActs } = await uncertain();
    await give("a1 resume");
    await after(1);
    expect(changeActs.asked).toEqual(["f1"]);
    say({ effects: others });
    expect(await after(1)).toBeUndefined();
    resolve(stop);
    expect(await after(1)).toEqual({
      kind: "accepted",
      text: "a1 resolvido: a consulta concluiu. Estado: em execução.",
    });
  });

  test("it still does not know: not before the reading ended, and with the same command, never again", async () => {
    const { give, after, say, changeActs, asked, process } = await uncertain();
    await give("a1 resume");
    expect(await after(20)).toBeUndefined();
    expect(await process().give(asked[0]!)).toEqual(
      pendingFor("a1 resume", "a Factory ainda espera o GitHub"),
    );
    say({ effects: [pending(instant(5))] });
    expect(await after(1)).toEqual({
      kind: "refused",
      code: "still-uncertain",
      text: "A Factory consultou de novo e ainda não sabe. a1 continua aberto.",
      next: null,
    });
    await give("a1 resume", 0);
    await after(1);
    expect(changeActs.asked).toEqual(["f1"]);
  });

  test.for(["settled", "gone"])("somebody knew it before the command: %s", async (how) => {
    const { give, after, say, resolve, changeActs, unit } = await uncertain();
    if (how === "gone") say({ effects: [] });
    else changeActs.effects.set("f1", { unit, state: "settled" });
    await give("a1 resume");
    resolve(stop);
    expect(await after(1)).toMatchObject({
      text: "a1 já tinha se resolvido quando o comando chegou. Estado: em execução.",
    });
    expect(changeActs.asked).toEqual([]);
  });

  test("another notice took the place of the first one: nobody says that it is still open", async () => {
    const { give, after, say, stop: open } = await uncertain();
    await give("a1 resume");
    await after(1);
    open({ ...stopBy("native-unresolved", "queue-exhausted") });
    await after(1);
    say({ effects: [pending(instant(5))] });
    expect(await after(1)).toMatchObject({
      code: "still-uncertain",
      text: "A Factory consultou de novo e ainda não sabe.",
    });
  });

  test("while the record of Engineering is damaged, nothing is decided", async () => {
    const { give, after, engineering, unit, say, changeActs } = await uncertain();
    engineering.changeSituation.kept.set(unit, "unreadable");
    await give("a1 resume");
    expect(await after(5)).toBeUndefined();
    expect(changeActs.asked).toEqual([]);
    say({ effects: [pending(null)] });
    await after(2);
    expect(changeActs.asked).toEqual(["f1"]);
  });

  test.for(["unknown-effect", "conflict"] as const)(
    "what Engineering answers only because of a defect: %s",
    async (kind) => {
      const place = await uncertain();
      place.changeActs.checkAgain = async () => ({ kind });
      await place.give("a1 resume");
      await expect(nextOf(place).run()).rejects.toThrow(
        new RegExp(`^Engineering did not take look-again 1-.*: ${kind}$`),
      );
    },
  );
});

test("the file with the request: it is read again, and the Work begins only when it can be read", async () => {
  const place = await linked();
  const { files, kept, issue, go, give, works, execution, ticket } = place;
  place.resources.slots.limit = 0;
  place.label();
  await go(1);
  const { digest } = ticket().open!.request;
  const text = files.get(digest)!;
  files.set(digest, "another");
  place.resources.slots.limit = 1;
  await go(2);
  expect(issue.comments.at(-1)!.body).toContain("O pedido guardado na Instalação está ilegível.");
  await give("a1 resume");
  await go(1);
  expect(kept.replies.get("1-c1")).toEqual({
    kind: "refused",
    code: "still-unreadable",
    text: "A Factory leu o registro de novo, e ele continua ilegível. a1 continua aberto.",
    next: null,
  });
  files.set(digest, text);
  await give("a1 resume");
  await go(2);
  expect(kept.replies.get("1-c2")).toEqual({
    kind: "accepted",
    text: "a1 resolvido: o pedido guardado voltou a ser lido. Estado: na fila.",
  });
  await go(1);
  expect(works()[0]!.work.requestLostSince).toBeNull();
  expect(execution.workRuns.runs.size).toBe(1);
});

describe("the Controller stops while it asks: it is not a defect, and nothing is recorded", () => {
  const never = () => new Promise<never>(() => {});
  const effects = [
    {
      effect: "f1",
      type: "branch",
      since: instant(0),
      nextAt: null,
      lastCheckedAt: null,
    },
  ] as const;
  test.for<[string, StopCode, (place: Awaited<ReturnType<typeof stopped>>) => void]>([
    ["Execution", "failed", ({ stopActs }) => void (stopActs.grantAttempt = never)],
    ["Engineering", "native-unresolved", ({ changeActs }) => void (changeActs.checkAgain = never)],
    [
      "Engineering, what it knows",
      "native-unresolved",
      ({ engineering }) => void (engineering.changeSituation.read = never),
    ],
  ])("%s", async ([, code, hang]) => {
    const place = await stopped(stopBy(code), { effects });
    hang(place);
    await place.give("a1 resume");
    const { run, stop } = nextOf(place);
    const running = run();
    // Until it asks the one that does not answer.
    await new Promise((resolve) => setImmediate(resolve));
    stop();
    expect(await running).toBeUndefined();
    expect(place.ticket().commands).toMatchObject([{ answer: { tasks: [{}], done: [] } }]);
  });
});

test("as soon as somebody did something, the Work is evaluated again", async () => {
  const place = await stopped(stopBy("failed"));
  await place.give("a1 resume");
  await place.process().evaluate();
  const isDue = () =>
    place
      .process()
      .plan(`work/${place.unit}`)
      .due.some(({ name }) => name === "evaluate");
  expect(isDue()).toBe(false);
  const { mark, run } = nextOf(place);
  await run();
  expect(isDue()).toBe(true);
  // Otherwise the loop would call it a defect.
  expect(nextOf(place).mark).not.toBe(mark);
  await place.rest();
  expect([isDue(), place.replyTo(1)]).toEqual([false, undefined]);
  await nextOf(place).run();
  expect([isDue(), place.replyTo(1)?.kind]).toEqual([true, "accepted"]);
});

test("somebody cancels what was about to be asked for: nothing goes out", async () => {
  const place = await stopped(stopBy("failed"));
  await place.give("a1 resume");
  const { run } = nextOf(place);
  await place.cancel();
  expect(await run()).toBeUndefined();
  expect(place.calls.map(({ name }) => name)).not.toContain("stopActs.grantAttempt");
});

describe("the Work ends before the command does", () => {
  test.for([
    ["canceled", "O Trabalho w1 já terminou, cancelado."],
    ["delivered", "O Trabalho w1 já foi entregue. Para uma demanda nova, abra outro Ticket."],
  ] as const)("%s", async ([how, text]) => {
    const place = await stopped(stopBy("attempts-exhausted"));
    const { give, cancel, go, publish, replyTo, stopActs, asked, process, stop, execution } = place;
    if (how === "delivered") {
      publish(false);
      stop(stopBy("attempts-exhausted"));
      await go(1);
    }
    const setLevel = execution.runControl.setLevel.bind(execution.runControl);
    execution.runControl.setLevel = async () => ({ kind: "withheld" });
    stopActs.isStopping = true;
    await give("a1 resume");
    await go(1);
    if (how === "canceled") await cancel();
    else place.merge();
    await go(1);
    expect(await process().give(asked[0]!)).toEqual(
      pendingFor("a1 resume", "a Factory ainda espera a atividade parar"),
    );
    execution.runControl.setLevel = setLevel;
    await go(3);
    expect(replyTo(1)).toEqual({ kind: "refused", code: "work-ended", text, next: null });
    expect(stopActs.runs.values().next().value!.limits.attempts).toBe(3);
  });
});

test("without a Controller, only what nobody else has to hear is done", async () => {
  const { create, go, kept } = await stopped(stopBy("attempts-exhausted"));
  const cli = create({ mode: "cli" });
  const command = { id: "1-cli", author: "ana" };
  expect(await cli.give({ command, ticket: "acme/a#41", text: "a1 resume" })).toEqual(
    pendingFor("a1 resume", "a Factory ainda espera o Controlador ser iniciado"),
  );
  await go(2);
  expect(kept.replies.get("1-cli")).toMatchObject({ kind: "accepted" });
});
