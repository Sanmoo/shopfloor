import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext, vi } from "vitest";
import { ticketsIn } from "../../src/adapters/records.ts";
import { owedReceivers } from "../../src/domain/work/work.ts";
import { drivingFor, spent } from "./driving.ts";

const silence = () => new Promise<never>(() => {});

async function begin(t: TestContext) {
  const place = await drivingFor(t);
  const { resources, execution, database, clock, workOf } = place;
  const world = {
    ...place,
    hasFallen: false,
    stopped: Promise.resolve(),
    request: vi.spyOn(resources.slots, "request"),
    setLimit: vi.spyOn(execution.stopActs, "setLimit"),
    replyTo: (command: string) => ticketsIn(database, clock).replyTo(command),
    unitOf: (reference: string) => workOf(reference).unit,
    runsOf: (reference: string) =>
      [...execution.workRuns.runs.values()]
        .map(({ request }) => request)
        .filter(({ unit }) => unit === workOf(reference).unit),
    /** What it is asked for is done, and until the fall nobody hears the answer. `unit`: only what is of this one. */
    lose: <Subject extends object>(subject: Subject, name: keyof Subject, unit?: string) => {
      type Asked = { readonly unit?: string; readonly owner?: { readonly unit: string } };
      const real = (subject[name] as (asked: Asked) => Promise<unknown>).bind(subject);
      Object.assign(subject, {
        [name]: async (asked: Asked) => {
          const answer = await real(asked);
          const isMeant = unit === undefined || unit === (asked.owner?.unit ?? asked.unit);
          return isMeant && !world.hasFallen ? await silence() : answer;
        },
      });
    },
  };
  return world;
}

scenarios(import.meta.filename, begin, {
  "que os agentes de {code} e {code} estão em curso": async (
    { putLabel, until, isAtWork },
    one,
    other,
  ) => {
    await putLabel(one, other);
    await until(() => [one, other].forEach(isAtWork));
  },
  "que o Trabalho de {code} foi cancelado, e ninguém confirmou que sabe do fim dele": async (
    place,
    reference,
  ) => {
    const { lose, until, head, give, module, workOf, resources, engineering } = place;
    const last = head(reference);
    lose(engineering.workUnits, "end", last.unit);
    lose(resources.slots, "end", last.unit);
    expect(await give(reference, "cancel")).toMatchObject({ kind: "pending" });
    lose(engineering.changeSituation, "read", last.unit);
    await module().runEndings.ended({ ...last, spent, retained: null });
    await until(() => expect(workOf(reference).work.status).toBe("ended"));
  },
  "que o comando {code} já mudou o limite de {code}, e a atividade ainda não seguiu": async (
    place,
    text,
    reference,
  ) => {
    const { spendTime, until, ticketFor, give, setLimit } = place;
    const { stopActs } = place.execution;
    await spendTime(reference);
    const proceed = stopActs.proceed.bind(stopActs);
    stopActs.proceed = (request) => (place.hasFallen ? proceed(request) : silence());
    await until(() => expect(ticketFor(reference).notices.open).toHaveLength(1));
    expect(await give(reference, text)).toMatchObject({ kind: "pending" });
    await until(() => expect(setLimit).toHaveBeenCalled());
  },
  "que a execução de {code} foi pedida, e a resposta se perdeu": async (place, reference) => {
    const { lose, putLabel, until, runsOf, execution } = place;
    lose(execution.workRuns, "implement");
    await putLabel(reference);
    await until(() => expect(runsOf(reference)).toHaveLength(1));
  },
  "que a Vaga de {code} foi pedida, e a resposta se perdeu": async (place, reference) => {
    const { lose, putLabel, until, workOf, resources } = place;
    lose(resources.slots, "request");
    lose(resources.slots, "read");
    await putLabel(reference);
    await until(() => expect(workOf(reference).work.slot).not.toBeNull());
  },
  "que a Reivindicação de {code} foi enviada, e a resposta se perdeu": async (place, reference) => {
    const { world, module, database, putLabel, saidIn } = place;
    const comment = world.comment.bind(world);
    world.comment = (...written) => {
      const answer = comment(...written);
      if (`#${written[0].number}` === reference) {
        // The Controller falls with the comment there, before it records that it is.
        const fall = "BEFORE UPDATE ON tickets BEGIN SELECT RAISE(ABORT, 'fall'); END";
        database.transaction((db) => db.run(`CREATE TRIGGER fall ${fall}`));
        place.stopped = module().stop();
      }
      return answer;
    };
    await putLabel(reference);
    await vi.waitFor(() => expect(saidIn(reference)).toHaveLength(1), {
      interval: 1,
      timeout: 5_000,
    });
    await place.stopped;
    database.transaction((db) => db.run("DROP TRIGGER fall"));
  },
  "o Controlador cai, e parte de novo": async (place) => {
    const { workOf, ticketFor, startAgain } = place;
    // What the start has to find.
    expect(owedReceivers(workOf("#41").work)).toEqual(["engineering", "resources", "ticket"]);
    expect(ticketFor("#42").commands).toMatchObject([{ answer: { tasks: [{ kind: "proceed" }] } }]);
    expect(workOf("#43").work.start).toMatchObject({ request: {}, isRefused: false });
    expect(workOf("#44").work).toMatchObject({ slot: { refusal: null }, start: null });
    expect(ticketFor("#45").effects).toMatchObject([{ sending: { isAccepted: false } }]);
    place.hasFallen = true;
    await startAgain();
  },
  "o Ticket {code} diz uma vez que o Trabalho foi cancelado, e a Vaga dele foi devolvida": async (
    { until, saidIn, workOf, unitOf, runsOf, resources, engineering, execution },
    reference,
  ) => {
    await until(() => {
      expect(saidIn(reference)).toHaveLength(2);
      expect(owedReceivers(workOf(reference).work)).toEqual([]);
    });
    expect(saidIn(reference)[1]).toContain("**Trabalho w1 cancelado**");
    const { allocation } = runsOf(reference)[0]!;
    expect(await resources.slots.read({ id: allocation! })).toEqual({ kind: "ended" });
    expect(engineering.workUnits.endOf(unitOf(reference))).not.toBeNull();
    expect(execution.runUnits.ended.has(unitOf(reference))).toBe(true);
  },
  "o comando em {code} teve a resposta: {code}": async (
    { until, replyTo, ticketFor, setLimit },
    reference,
    text,
  ) => {
    await until(() => expect(ticketFor(reference).commands).toEqual([]));
    expect(replyTo("1-a1 resume minutes 60")).toEqual({ kind: "accepted", text });
    expect(setLimit).toHaveBeenCalledOnce();
  },
  "o agente de {code} está em curso, numa execução só": async (
    { until, isAtWork, runsOf },
    reference,
  ) => {
    await until(() => isAtWork(reference));
    expect(runsOf(reference)).toHaveLength(1);
  },
  "o agente de {code} está em curso, na Vaga que já era dele": async (
    { until, isAtWork, runsOf, unitOf, request },
    reference,
  ) => {
    await until(() => isAtWork(reference));
    const asked = request.mock.calls.filter(([{ owner }]) => owner.unit === unitOf(reference));
    const ids = new Set(asked.map(([{ id }]) => id));
    expect(runsOf(reference).map(({ allocation }) => allocation)).toEqual([...ids]);
  },
  "{code} tem uma Reivindicação só": async ({ until, ticketFor, saidIn }, reference) => {
    await until(() => expect(ticketFor(reference).effects).toEqual([]));
    expect(saidIn(reference)).toHaveLength(1);
  },
  "nada aparece quebrado": async ({ expectWhole }) => expectWhole(),
});
