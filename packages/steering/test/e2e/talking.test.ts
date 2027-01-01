import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { sampleStop } from "@factory/execution/api-test/run-events";
import { scenarios } from "@factory/shared/scenarios";
import { textOf } from "@factory/shared/clock";
import { failures } from "@factory/shared/work-loop";
import { expect, type TestContext, vi } from "vitest";
import { ended } from "../../src/domain/work/status.ts";
import {
  canceled,
  knownRun,
  registered,
  runOver,
  spentOf,
  type Work,
} from "../../src/domain/work/work.ts";
import { asked, over, spent } from "../runs.ts";
import { runningFor } from "./running.ts";

const until = { interval: 1, timeout: 5_000 };
const hour = 60 * 60_000;

async function begin(t: TestContext) {
  const place = await runningFor(t, 41, 42);
  const { issues, requestOf, works, module, clock, execution, engineering, resources } = place;
  const { runControl, stopActs } = execution;
  const { workUnits } = engineering;
  const { slots } = resources;
  const requests = new Map(issues.map((issue) => [`#${issue.number}`, requestOf(issue)]));
  const requestFor = (reference: string) => requests.get(reference)!;
  const spies = {
    setLevel: vi.spyOn(runControl, "setLevel"),
    checkAgain: vi.spyOn(stopActs, "checkAgain"),
    endUnit: vi.spyOn(workUnits, "end"),
    endAllocation: vi.spyOn(slots, "end"),
  };
  return {
    ...place,
    spies,
    requestFor,
    issueOf: (reference: string) => issues.find(({ number }) => `#${number}` === reference)!,
    workFor: (reference: string) => works.find(requestFor(reference).unit) as Work,
    /** With the loop, until what it does passes the check. The time goes on only by `ms`. */
    during: async (check: () => void, ms: number) => {
      module().start();
      await clock.advance(ms);
      await vi.waitFor(check, until);
      await module().stop();
    },
    stop: "",
    orders: [] as { readonly run: string; readonly level: string; readonly at: number }[],
  };
}
type World = Awaited<ReturnType<typeof begin>>;

const levelOf = ({ execution, requestFor }: World, reference: string) =>
  execution.runControl.levels.get(requestFor(reference).run);
const stopFor = ({ stop }: World) => {
  const { causes, ...held } = sampleStop("native-held");
  const fact = { code: "authorization-inconclusive", text: "ninguém sabe" };
  return { ...held, stop, causes: causes.map((each) => ({ ...each, fact })) };
};
const broken = () => Promise.reject(new Error("it broke"));

scenarios(import.meta.filename, begin, {
  "que os Trabalhos dos Tickets {code} e {code} têm, cada um, uma execução corrente": (
    { workFor },
    one,
    other,
  ) => {
    for (const each of [one, other]) expect(workFor(each).currentRun).not.toBeNull();
  },
  "que o Trabalho de {code} terminou, e que Engenharia falha a cada chamada": async (
    { works, requestFor, engineering, spies, clock },
    reference,
  ) => {
    const { unit, run } = requestFor(reference);
    const { targets } = sampleDefinition();
    engineering.workUnits.define("d", targets);
    const target = Object.keys(targets)[0]!;
    const request = { unit, definition: "d", target, ticketSlug: "a", footer: "" };
    await engineering.workUnits.register(request);
    const cause = { code: "one", text: "one" };
    works.update(unit, (work) =>
      ended(canceled(runOver(registered(work), run, over), cause), textOf(clock.now())),
    );
    spies.endUnit.mockImplementation(broken);
  },
  "que Execução falha a cada ordem de suspender": ({ spies, execution }) => {
    const { levels } = execution.runControl;
    spies.setLevel.mockImplementation(async ({ run, version, level }) => {
      if (level === "suspended") throw new Error("it broke");
      levels.set(run, { version, level });
      return { kind: "set" };
    });
  },
  "que Execução não responde a nenhuma ordem": ({ spies, orders, clock }) => {
    spies.setLevel.mockImplementation(({ run, level }) => {
      orders.push({ run, level, at: clock.elapsed() });
      return new Promise(() => {});
    });
  },
  "a Factory lê os Tickets, e passam cinco minutos": async ({
    module,
    restart,
    clock,
    cycle,
    orders,
  }) => {
    // One that was stopped waits for nobody any more: only a new one has the 10 s.
    await restart();
    module().start();
    await clock.advance(60_000);
    await cycle();
    await vi.waitFor(() => expect(orders).toHaveLength(1), until);
    await clock.advance(5 * 60_000);
    await module().stop();
  },
  "a Factory repete a ordem de encerrar a execução de {code} a cada minuto": (
    { orders, requestFor },
    reference,
  ) => {
    const { run } = requestFor(reference);
    for (const order of orders) expect(order).toMatchObject({ run, level: "ended" });
    // The 10 s without an answer, and the wait of the series.
    const seconds = orders.slice(1).map(({ at }, index) => (at - orders[index]!.at) / 1000);
    expect(seconds).toEqual([11, 20, 70, 70, 70]);
  },
  "o defeito com {code} aparece": ({ database, requestFor }, reference) => {
    expect(failures(database)).toMatchObject([
      {
        object: `work-debts/${requestFor(reference).unit}/execution`,
        message: expect.stringContaining("had no answer in 10 s"),
      },
    ]);
  },
  "Execução volta a responder": async ({ spies, during, execution }) => {
    spies.setLevel.mockRestore();
    await during(() => expect(execution.runControl.levels.size).toBe(1), 60_000);
  },
  "passa uma hora": ({ during, spies }) => {
    const { length } = spies.endUnit.mock.calls;
    const { length: orders } = spies.setLevel.mock.calls;
    return during(() => {
      const calls = spies.endUnit.mock.calls.length - length;
      expect(calls + spies.setLevel.mock.calls.length - orders).toBeGreaterThan(0);
    }, hour);
  },
  "alguém tira a label de {code}": ({ issueOf }, reference) => {
    issueOf(reference).labels = [];
  },
  "a Factory lê os Tickets": ({ pass }) => pass(),
  "Execução sabe que a execução de {code} tem de acabar": (place, reference) => {
    expect(levelOf(place, reference)).toMatchObject({ level: "ended" });
  },
  "Execução ainda não sabe do fim da Unidade de {code}": ({ execution, requestFor }, reference) => {
    expect(execution.runUnits.ended.has(requestFor(reference).unit)).toBe(false);
  },
  "Engenharia volta a responder": async ({ spies, during, execution }) => {
    spies.endUnit.mockRestore();
    // The longest wait of a defect.
    await during(() => expect(execution.runUnits.ended.size).toBe(1), hour / 4);
  },
  "Engenharia e Execução sabem do fim da Unidade de {code}": (
    { execution, engineering, requestFor, expectSound },
    reference,
  ) => {
    const { unit } = requestFor(reference);
    const at = engineering.workUnits.endOf(unit);
    expect(at).not.toBeNull();
    expect([...execution.runUnits.ended]).toEqual([[unit, at]]);
    expectSound();
  },
  "que o GitHub não responde a um ciclo": ({ doubt }) => doubt(),
  "o GitHub não responde a um ciclo": ({ doubt }) => doubt(),
  "o defeito com {code} some": ({ database, requestFor }, reference) => {
    const objects = failures(database).map(({ object }) => object);
    expect(objects).not.toContain(`work-debts/${requestFor(reference).unit}/execution`);
  },
  "que Execução, parando, não aceita soltar a execução de {code}": async (
    { execution, spies, module, clock, cycle, requestFor },
    reference,
  ) => {
    execution.runControl.isStopping = true;
    const { run } = requestFor(reference);
    // The loop goes on: how long to wait is only in its memory.
    module().start();
    await clock.advance(60_000);
    await cycle();
    const refused = { run, version: 2, level: "free" };
    await vi.waitFor(() => expect(spies.setLevel).toHaveBeenCalledWith(refused), until);
    await clock.advance(0);
  },
  "Engenharia conta que o PR de {code} foi integrado em outra branch": async (
    { module, requestFor },
    reference,
  ) => {
    const { unit } = requestFor(reference);
    const merged = { unit, pullRequest: 7, branch: "release/2.x" };
    await module().observedIntegration.integratedElsewhere(merged);
  },
  "Execução sabe na hora que a execução de {code} tem de acabar": async (place, reference) => {
    const check = () => expect(levelOf(place, reference)).toEqual({ version: 3, level: "ended" });
    await vi.waitFor(check, until);
    await place.module().stop();
  },
  "que a execução de {code} já acabou, e o aviso ainda não chegou": (
    { execution, requestFor },
    reference,
  ) => {
    execution.runControl.finals.set(requestFor(reference).run, { kind: "final", ...over });
  },
  "o Trabalho de {code} não tem mais execução corrente": ({ workFor }, reference) => {
    expect(workFor(reference).currentRun).toBeNull();
  },
  "a Vaga de {code} ainda não foi solta": ({ spies, workFor }, reference) => {
    expect(knownRun(workFor(reference), "r1").allocation).not.toBeNull();
    expect(spies.endAllocation).not.toHaveBeenCalled();
  },
  "o aviso do fim da execução de {code} chega": async (
    { module, requestFor, clock, workFor },
    reference,
  ) => {
    const head = { ...requestFor(reference), number: 4, at: textOf(clock.now()) };
    const check = () => expect(workFor(reference).debts.queue).toMatchObject([{ to: "ticket" }]);
    // The loop already sleeps when it comes: without somebody to wake it, nothing goes out until the next minute.
    module().start();
    await clock.advance(0);
    await module().runEndings.ended({ ...head, spent, retained: null });
    await vi.waitFor(check, until);
    await module().stop();
  },
  "a Vaga de {code} é solta na hora, e o gasto conta uma vez": freed,
  "a Vaga de {code} foi solta uma vez só, e o gasto conta uma vez": freed,
  "o Controlador parte de novo": async ({ restart, pass }) => {
    await restart();
    await pass();
  },
  "que a execução de {code} parou porque ninguém sabia se ela podia publicar": async (
    place,
    reference,
  ) => {
    const { execution, requestFor, module, clock } = place;
    const { unit, run } = requestFor(reference);
    place.stop = execution.stopActs.stopRun(run, ["native-held"]);
    const at = textOf(clock.now());
    await module().runEvents.stopOpened({ unit, run, number: 1, at, stop: stopFor(place) });
  },
  "a Factory manda Execução verificar de novo a Parada de {code}": checked,
  "a Factory mandou verificar de novo a Parada de {code} uma vez só": checked,
});

function freed({ spies, requestFor, workFor, expectSound }: World, reference: string) {
  const { unit, run } = requestFor(reference);
  const request = { id: asked(run).allocation, owner: { type: "work", unit } };
  expect(spies.endAllocation.mock.calls).toEqual([[request]]);
  expect(spentOf(workFor(reference))).toEqual(spent);
  expectSound();
}

function checked({ spies, requestFor, stop, expectSound }: World, reference: string) {
  const act = expect.stringMatching(/^[0-9a-f-]{36}$/);
  const { run } = requestFor(reference);
  expect(spies.checkAgain.mock.calls).toEqual([[{ run, stop, act }]]);
  expectSound();
}
