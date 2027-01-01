import { sampleStop } from "@factory/execution/api-test/run-events";
import { textOf } from "@factory/shared/clock";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext, vi } from "vitest";
import type { Work } from "../../src/domain/work/work.ts";
import { runningFor } from "./running.ts";

const seen = (check: () => void) => vi.waitFor(check, { interval: 1, timeout: 5_000 });
const first = sampleStop("attempts-exhausted");
const both = { ...first, causes: [...first.causes, ...sampleStop("queue-exhausted").causes] };

async function begin(t: TestContext) {
  const place = await runningFor(t, 41);
  const { issues, requestOf, restart, module, clock, cycle } = place;
  const [issue] = issues as [(typeof issues)[0]];
  const request = requestOf(issue);
  const turnOn = async () => {
    await restart();
    module().start();
    await clock.advance(60_000);
    await cycle();
  };
  await turnOn();
  let number = 0;
  return {
    ...place,
    issue,
    turnOn,
    head: () => ({ ...request, number: (number += 1), at: textOf(clock.now()) }),
    work: () => place.works.find(request.unit) as Work,
    notices: () => place.ticketOf(issue)!.notices,
    /** Without the claim and the markers. GitHub shows each one at the next reading. */
    said: async (count: number) => {
      await seen(() => expect(issue.comments).toHaveLength(count + 1));
      await seen(() => expect(place.ticketOf(issue)!.effects).toEqual([]));
      return issue.comments.slice(1).map(({ body }) => body.split("\n").slice(1).join("\n"));
    },
  };
}

scenarios(import.meta.filename, begin, {
  "que o agente do Ticket está em curso": ({ work }) => {
    expect(work().currentRun).not.toBeNull();
  },
  "as Tentativas da atividade dele acabam": async ({ module, head }) => {
    await module().runEvents.stopOpened({ ...head(), stop: first });
  },
  "o Ticket diz uma vez, no Aviso {code}, que {code} falhou 3 vezes": async (
    { said },
    name,
    step,
  ) => {
    expect(await said(1)).toEqual([
      `**Aviso ${name}: A atividade \`${step}\` falhou 3 vezes**

A Factory tentou 3 vezes. A última falha: o ambiente sumiu.

**Quem resolve:** quem cuida deste Ticket

- Na CLI da Instalação, \`factory ticket acme/a#41 ${name} resume\`: tenta mais uma vez.
- Para desistir: retire a label \`ready-for-agent\`.`,
    ]);
  },
  "o Trabalho não pede uma Vaga enquanto espera uma pessoa": ({ work, notices }) => {
    expect(notices().open).toHaveLength(1);
    expect(work()).toMatchObject({ seeks: null, slot: null });
  },
  "o Controlador parte de novo, e os modelos da fila também acabam": async ({
    turnOn,
    module,
    head,
  }) => {
    await turnOn();
    await module().runEvents.stopOpened({ ...head(), stop: both });
  },
  "o Ticket diz, no Aviso {code}, que nenhum modelo respondeu, e que ele substitui o {code}":
    async ({ said }, name, before) => {
      const all = await said(2);
      expect(all[1]!.split("\n").slice(0, 3)).toEqual([
        `Este aviso substitui o \`${before}\`.`,
        "",
        `**Aviso ${name}: Nenhum modelo da fila respondeu**`,
      ]);
    },
  "a Parada se resolve": async ({ module, head }) => {
    await module().runEvents.stopResolved({ ...head(), stop: first.stop });
  },
  "nenhum Aviso continua aberto, e o Ticket não diz mais nada": async ({
    notices,
    said,
    expectSound,
  }) => {
    await seen(() => expect(notices().open).toEqual([]));
    await said(2);
    expectSound();
  },
});
