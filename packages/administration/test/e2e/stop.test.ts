import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext, vi } from "vitest";
import { example } from "../domain/example.ts";
import { administrationFor } from "./administration.ts";

const at = (time: string) => `2026-12-24T${time}Z`;
const items = [{ subject: "Sandbox S3", cause: "não terminou", action: "espere" }];

async function begin(t: TestContext) {
  const place = await administrationFor(t);
  const { clock, module } = place;
  return {
    ...place,
    /** When Execution was told of a change that it broke with. */
    told: [] as string[],
    until: (time: string) => clock.advance(clock.now().until(at(time)).total("milliseconds")),
    mayStart: async () => (await module().operatingCondition.check({ act: "start" })).kind,
  };
}

scenarios(import.meta.filename, begin, {
  "que o Controlador partiu às {time}, com a revisão {int} aplicada": async (
    { clock, restart, write, apply },
    time,
    revision,
  ) => {
    clock.set(at(time));
    (await restart()).start();
    await write(example);
    expect(await apply("ops")).toMatchObject({ kind: "applied", revision });
    await clock.advance(0);
  },
  "que Recursos tem a Sandbox S3 em curso": ({ stops }) => {
    stops.resources.answer = { kind: "pending", items };
  },
  "que Execução falha a cada aviso que recebe": ({ changes, clock, told }) => {
    vi.spyOn(changes.execution, "changed").mockImplementation(async () => {
      told.push(String(clock.now()));
      throw new Error("broken");
    });
  },
  "que o aviso da revisão 1 a Execução falhou nestes horários:": async ({ until, told }, times) => {
    await until("22:00:00");
    expect(told).toEqual(times.map(([time]) => at(time!)));
  },

  "às {time} o time manda parar": async ({ clock, module }, time) => {
    clock.set(at(time));
    await module().installationControl.stop({ command: { id: "1-1", author: "ops" } });
    await clock.advance(0);
  },
  "a Sandbox S3 termina": ({ stops }) => {
    stops.resources.answer = { kind: "confirmed" };
  },
  "o Controlador parte de novo": async ({ restart }) => {
    await restart();
  },

  "Execução e Recursos são avisados na hora": ({ changes }) => {
    // Each one was already told of the revision 1.
    expect([changes.execution.told, changes.resources.told]).toEqual([2, 2]);
  },
  "às {time} Execução é avisada, sem esperar a próxima tentativa, que seria às 22:00:11": (
    { told },
    time,
  ) => {
    expect(told.at(-1)).toBe(at(time));
  },
  "às {time} a situação da Instalação mostra o Controlador parando, à espera da Sandbox S3, de Recursos":
    async ({ until, module }, time) => {
      await until(time);
      expect((await module().installationView.view()).controller).toMatchObject({
        state: "stopping",
        waiting: [{ participant: "resources", items }],
      });
    },
  "o Controlador ainda não saiu": ({ exits }) => {
    expect(exits).toEqual([]);
  },
  "às {time} o Controlador sai, por uma parada segura": async ({ clock, exits }, time) => {
    // Much later, it did not leave again.
    await clock.advance(60_000);
    expect(exits).toEqual([["confirmed", at(time)]]);
  },
  "até ali o Controlador perguntou a Recursos a cada 2 segundos": ({ stops }) => {
    // From 22:00:02 on: at 22:00:00 nobody knew of the stop yet.
    expect(stops.resources.asked).toBe(8);
  },
  "nada pode começar até o Controlador partir de novo": async ({ mayStart }) => {
    expect(await mayStart()).toBe("withheld");
  },
  "a situação da Instalação mostra o Controlador parado às {time}, por uma parada segura": async (
    { restart },
    time,
  ) => {
    expect((await (await restart("cli")).installationView.view()).controller).toEqual({
      state: "stopped",
      end: "confirmed",
      at: `2026-12-24T${time}.000Z`,
    });
  },
  "o trabalho pode começar": async ({ mayStart }) => {
    expect(await mayStart()).toBe("allowed");
  },
  "nenhuma falha aparece no log": ({ logged }) => {
    expect(logged).toEqual([]);
  },
});
