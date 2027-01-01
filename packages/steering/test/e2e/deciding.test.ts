import { sampleChange } from "@factory/engineering/api-test/change-situation";
import { sampleReadiness } from "@factory/engineering/api-test/readiness-situation";
import { sampleSituation } from "@factory/execution/api-test/run-situation";
import { textOf } from "@factory/shared/clock";
import { scenarios } from "@factory/shared/scenarios";
import { failures } from "@factory/shared/work-loop";
import { expect, type TestContext, vi } from "vitest";
import { knownRun, type Work } from "../../src/domain/work/work.ts";
import { spent } from "../runs.ts";
import { runningFor } from "./running.ts";

/** The loop goes on all the time, and each step waits for what it says. */
const seen = (check: () => void) => vi.waitFor(check, { interval: 1, timeout: 5_000 });

async function begin(t: TestContext) {
  const place = await runningFor(t, 41, 42);
  const { issues, requestOf, works, module, restart, clock, cycle, engineering } = place;
  const requests = new Map(issues.map((issue) => [`#${issue.number}`, requestOf(issue)]));
  const requestFor = (reference: string) => requests.get(reference)!;
  const { changeSituation, readinessSituation } = engineering;
  const reading = vi.spyOn(readinessSituation, "read");
  const readChange = changeSituation.read.bind(changeSituation);
  const changing = vi.spyOn(changeSituation, "read");
  /** Every Work was evaluated by a Controller that just started. */
  const begun = async () => {
    await restart();
    reading.mockClear();
    module().start();
    await seen(() => expect(reading.mock.calls.length).toBeGreaterThanOrEqual(issues.length));
    await clock.advance(0);
  };
  const pass = async () => {
    await clock.advance(60_000);
    await cycle();
  };
  await begun();
  return {
    ...place,
    requestFor,
    readChange,
    changing,
    workFor: (reference: string) => works.find(requestFor(reference).unit) as Work,
    issueOf: (reference: string) => issues.find(({ number }) => `#${number}` === reference)!,
    pass,
    startAgain: async () => {
      await begun();
      await pass();
    },
    publish: (reference: string) => {
      const { unit } = requestFor(reference);
      changeSituation.kept.set(unit, sampleChange());
      readinessSituation.kept.set(unit, sampleReadiness());
    },
    conclude: async (reference: string) => {
      const end = { outcome: "complete", show: [] } as const;
      const head = { ...requestFor(reference), number: 1, at: textOf(clock.now()) };
      await module().runEndings.concluded({ ...head, end, spent });
    },
    /** What stays as it was. */
    since: "",
  };
}

const model = "claude-opus-5-5";
const quota = { code: "model-quota", text: `A cota de ${model} acabou.` };

scenarios(import.meta.filename, begin, {
  "que os Trabalhos dos Tickets {code} e {code} têm, cada um, uma execução corrente": (
    { workFor },
    one,
    other,
  ) => {
    for (const each of [one, other]) expect(workFor(each).currentRun).not.toBeNull();
  },
  "que Engenharia falha quando alguém pergunta por {code}": (
    { readChange, changing, requestFor },
    reference,
  ) => {
    changing.mockImplementation(async (request) => {
      if (request.unit === requestFor(reference).unit) throw new Error("it broke");
      return await readChange(request);
    });
  },
  "alguém tira a label de {code}": ({ issueOf }, reference) => {
    issueOf(reference).labels = [];
  },
  "a execução de {code} conclui, com o PR aberto": async ({ publish, conclude }, reference) => {
    publish(reference);
    await conclude(reference);
  },
  "a execução de {code} conclui, sem PR": ({ conclude }, reference) => conclude(reference),
  "o PR de {code} aparece": ({ publish }, reference) => publish(reference),
  "a execução de {code} devolve a Vaga, e espera a cota até as 15:00": async (
    { execution, requestFor, workFor, module },
    reference,
  ) => {
    const { unit, run } = requestFor(reference);
    const delay = { reason: quota, since: "", until: "2026-12-26T15:00:00.000Z" };
    const [activity] = sampleSituation.occurrences;
    const occurrences = [{ ...activity!, state: "waiting", delay }] as const;
    execution.runSituation.kept.set(run, {
      ...sampleSituation,
      occurrences,
      stops: [],
      native: [],
    });
    // It does not hold a slot while it waits.
    const allocation = knownRun(workFor(reference), run).allocation!;
    const head = { unit, run, number: 1, at: delay.until };
    await module().runEvents.environmentReleased({ ...head, allocation });
  },
  "a Factory lê os Tickets": ({ pass }) => pass(),
  "o GitHub não responde a um ciclo": async ({ provider, pass, workFor }) => {
    provider.trouble({ kind: "server-error", status: 502 }, { module: "steering", times: 1 });
    await pass();
    await seen(() => expect(workFor("#41").restrictions).toHaveLength(1));
  },
  "o Controlador parte de novo": ({ startAgain }) => startAgain(),
  "Engenharia volta a responder": async ({ changing, pass }) => {
    changing.mockRestore();
    await pass();
  },
  "Execução sabe que a execução de {code} tem de acabar": async (
    { execution, requestFor },
    reference,
  ) => {
    const { levels } = execution.runControl;
    await seen(() =>
      expect(levels.get(requestFor(reference).run)).toMatchObject({ level: "ended" }),
    );
  },
  "o Trabalho de {code} está: {code}": async (place, reference, text) => {
    await seen(() => expect(place.workFor(reference).shown).toMatchObject({ text }));
    place.since = place.workFor(reference).shown.since;
  },
  "o Trabalho de {code} está assim desde a mesma hora": ({ workFor, since }, reference) => {
    expect(workFor(reference).shown).toMatchObject({ code: "waits-quota", since });
  },
  "só o Trabalho de {code} aparece com defeito": ({ database, requestFor }, reference) => {
    const broken = failures(database).map(({ object, operation }) => [object, operation]);
    expect(broken).toEqual([[`work/${requestFor(reference).unit}`, "evaluate"]]);
  },
  "nenhum Trabalho aparece com defeito": async ({ database, expectSound }) => {
    await seen(() => expect(failures(database)).toEqual([]));
    expectSound();
  },
  "a Factory sabe que {code} ficaria parado sem ninguém saber": async (place, reference) => {
    await seen(() => expect(place.workFor(reference).silentSince).not.toBeNull());
    place.since = place.workFor(reference).silentSince!;
  },
  "a Factory sabe disso desde a mesma hora": ({ workFor, since }) => {
    expect(workFor("#41").silentSince).toBe(since);
  },
  "{code} não precisa mais de ninguém": async ({ workFor }, reference) => {
    await seen(() => expect(workFor(reference).silentSince).toBeNull());
    expect(workFor(reference).shown.code).toBe("waits-review");
  },
});
