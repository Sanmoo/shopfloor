import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sampleChange } from "@factory/engineering/api-test/change-situation";
import { sampleReadiness } from "@factory/engineering/api-test/readiness-situation";
import { textOf } from "@factory/shared/clock";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext, vi } from "vitest";
import type { Work } from "../../src/domain/work/work.ts";
import { idOf, label } from "../application/installation.ts";
import { spent } from "../runs.ts";
import { steeringFor } from "./steering.ts";

const seen = (check: () => void) => vi.waitFor(check, { interval: 1, timeout: 5_000 });

async function begin(t: TestContext) {
  const place = await steeringFor(t);
  const { world, module, restart, cycle, clock, works, resources } = place;
  const repository = world.create("acme/a", 1);
  const issueOf = (reference: string) =>
    world.issues.find(({ number }) => `#${number}` === reference)!;
  /** Also after it ended. */
  const unitOf = (reference: string) => works.ofTicket(idOf(issueOf(reference)))[0]!.unit;
  /** What each Work got: the allocations, in order. */
  const granted = new Map<string, string[]>();
  const { slots } = resources;
  const request = slots.request.bind(slots);
  const after = { granted: (_unit: string) => {} };
  slots.request = async (asked) => {
    const answer = await request(asked);
    if (answer.kind === "granted") {
      const { unit } = asked.owner;
      granted.set(unit, [...(granted.get(unit) ?? []), asked.id]);
      after.granted(unit);
    }
    return answer;
  };
  const end = slots.end.bind(slots);
  slots.end = async (asked) => {
    const answer = await end(asked);
    // Resources tells it before it answers.
    if (answer.kind === "ended") await module().slotChanges.changed();
    return answer;
  };
  return {
    ...place,
    after,
    issueOf,
    unitOf,
    workFor: (reference: string) => works.find(unitOf(reference)) as Work,
    allocationOf: (reference: string) => granted.get(unitOf(reference))?.[0],
    runsOf: (reference: string) =>
      place.execution.workRuns.runs
        .values()
        .map((run) => run.request)
        .filter(({ unit }) => unit === unitOf(reference))
        .toArray(),
    admit: async (references: readonly string[]) => {
      for (const reference of references) world.open(repository, Number(reference.slice(1)), label);
      place.entry.isOpen = true;
      module().start();
      await cycle();
      await seen(() => {
        for (const each of references)
          expect(works.find(unitOf(each))).toMatchObject({ seeks: "run" });
      });
    },
    startAgain: async () => {
      place.operatingCondition.isStopping = false;
      await restart();
      module().start();
      await clock.advance(60_000);
      await cycle();
    },
  };
}

scenarios(import.meta.filename, begin, {
  "que a única Vaga da Instalação está em uso": ({ resources }) => {
    resources.slots.limit = 0;
  },
  "que os Tickets {code} e {code} foram admitidos, nesta ordem": ({ admit }, one, other) =>
    admit([one, other]),
  "a Vaga fica livre": async ({ resources, module }) => {
    resources.slots.limit = 1;
    await module().slotChanges.changed();
  },
  "que a Instalação vai parar assim que {code} receber a Vaga": (place, reference) => {
    const unit = place.unitOf(reference);
    place.after.granted = (to) => void (place.operatingCondition.isStopping ||= to === unit);
  },
  "que Execução aceita o começo de {code}, e a resposta se perde": (
    { execution, unitOf },
    reference,
  ) => {
    const { workRuns } = execution;
    const implement = workRuns.implement.bind(workRuns);
    const unit = unitOf(reference);
    workRuns.implement = async (request) => {
      const answer = await implement(request);
      if (request.unit !== unit) return answer;
      workRuns.implement = implement;
      return await new Promise(() => {});
    };
  },
  "que alguém altera o Pedido guardado de {code}": async (
    { deps, ticketOf, issueOf },
    reference,
  ) => {
    const folder = join(deps.directory, "contents");
    const { digest } = ticketOf(issueOf(reference))!.open!.request;
    expect(await readdir(folder)).toContain(digest);
    await writeFile(join(folder, digest), "Faça outra coisa.");
  },
  "a execução de {code} começa, com {int} minutos e {int} dólares": async (
    { runsOf, workFor },
    reference,
    minutes,
    dollars,
  ) => {
    await seen(() =>
      expect(workFor(reference)).toMatchObject({ start: null, shown: { code: "running" } }),
    );
    const costMicroUsd = dollars * 1_000_000;
    expect(runsOf(reference)).toMatchObject([{ reserve: { minutes, costMicroUsd } }]);
  },
  "a execução de {code} começa uma vez só, na mesma Vaga": async (
    { runsOf, workFor, allocationOf, expectSound },
    reference,
  ) => {
    await seen(() =>
      expect(workFor(reference)).toMatchObject({ start: null, shown: { code: "running" } }),
    );
    expect(runsOf(reference)).toMatchObject([{ allocation: allocationOf(reference) }]);
    expectSound();
  },
  "o agente de {code} recebe de que Ticket é o trabalho": ({ runsOf, issueOf }, reference) => {
    const [{ files }] = runsOf(reference) as [ReturnType<typeof runsOf>[number]];
    expect(files.map(({ path }) => path)).toEqual(["request/ticket.json"]);
    expect(JSON.parse(files[0]!.text)).toMatchObject({
      reference: `acme/a${reference}`,
      title: issueOf(reference).title,
    });
  },
  "Engenharia conhece a branch de {code}": async ({ engineering, unitOf }, reference) => {
    // It throws for a unit that nobody registered.
    expect(engineering.workUnits.endOf(unitOf(reference))).toBeNull();
  },
  "o Trabalho de {code} está: {code}": ({ workFor }, reference, text) => {
    expect(workFor(reference).shown).toMatchObject({ text });
  },
  "a execução de {code} conclui, com o PR aberto": async (place, reference) => {
    const { engineering, execution, unitOf, workFor, module, clock } = place;
    const unit = unitOf(reference);
    const { run } = workFor(reference).currentRun!;
    engineering.changeSituation.kept.set(unit, sampleChange());
    engineering.readinessSituation.kept.set(unit, sampleReadiness());
    execution.workRuns.final.add(run);
    const end = { outcome: "complete", show: [] } as const;
    const head = { unit, run, number: 1, at: textOf(clock.now()) };
    await module().runEndings.concluded({ ...head, end, spent });
    await seen(() => expect(workFor(reference).debts.queue).toMatchObject([{ to: "ticket" }]));
  },
  "a Vaga de {code} foi devolvida": async ({ resources, allocationOf, expectSound }, reference) => {
    const id = allocationOf(reference)!;
    await vi.waitFor(async () =>
      expect(await resources.slots.read({ id })).toEqual({ kind: "ended" }),
    );
    expectSound();
  },
  "nenhuma execução começa": async ({ execution, allocationOf, workFor }) => {
    await seen(() =>
      expect(workFor("#41").start).toMatchObject({ allocation: allocationOf("#41") }),
    );
    for (let turn = 0; turn < 20; turn += 1) await new Promise(setImmediate);
    expect(execution.workRuns.runs.size).toBe(0);
  },
  "alguém tira a label de {code}": ({ issueOf }, reference) => {
    issueOf(reference).labels = [];
  },
  "o Controlador parte de novo": ({ startAgain }) => startAgain(),
  "o Controlador cai, e parte de novo": async ({ startAgain, execution }) => {
    await seen(() => expect(execution.workRuns.runs.size).toBe(1));
    await startAgain();
  },
  "a execução de {code} nunca começou": ({ runsOf }, reference) => {
    expect(runsOf(reference)).toEqual([]);
  },
});
