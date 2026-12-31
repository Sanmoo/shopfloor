import { appendFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext, vi } from "vitest";
import type { AgentOrder, TurnMessage } from "../../src/application/agent-port.ts";
import type { Level } from "../../src/api/types.ts";
import { flush } from "../application/ceasing.ts";
import { type AgentMachine, agentMachine, diskFiles } from "../doubles/agent-machine.ts";
import type { Move } from "../doubles/agent-script.ts";
import { requestOf } from "../request.ts";
import { executionFor } from "./execution.ts";

async function begin(t: TestContext) {
  const machines: AgentMachine[] = [];
  /** What each agent was told. */
  const heard: TurnMessage[] = [];
  const orders: AgentOrder[] = [];
  /** The first one delivers only then. */
  const result = Promise.withResolvers<void>();
  const place = await executionFor(t, ({ directory }) => {
    machines[0] ??= agentMachine(
      ({ order, message, number }) => {
        heard.push(message);
        orders.push(order);
        const wait: Move = number === 1 ? { act: () => result.promise } : { hang: true };
        return [{ say: "I begin." }, wait, { deliver: { alerts: [] } }];
      },
      { files: diskFiles, directory },
    );
    return machines[0].agents();
  });
  place.definitionContent.keep(sampleDefinition());
  place.definitionContent.apply(sampleDefinition().version);
  const e1 = () => place.runs.find("r1")!;
  return {
    ...place,
    heard,
    orders,
    result,
    e1,
    machine: machines[0]!,
    alive: () => [...machines[0]!.processes.values()].filter(({ isAlive }) => isAlive),
    setLevel: async (version: number, level: Level) => {
      const order = { run: "r1", version, level };
      expect(await place.module().runControl.setLevel(order)).toEqual({ kind: "set" });
    },
  };
}
type World = Awaited<ReturnType<typeof begin>>;

const inTime = ({ clock }: World, isSo: () => void) =>
  vi.waitFor(
    async () => {
      await clock.advance(250);
      isSo();
    },
    { timeout: 8000, interval: 5 },
  );
/** The one that took the place of the first is in its turn. */
async function another(world: World) {
  await inTime(world, () => expect(world.heard).toHaveLength(2));
  return world.heard[1]!;
}
/** The file of the conversation of the first, once it is kept. */
async function keptBy(world: World) {
  await inTime(world, () => expect(world.e1().occurrences[0]!.session).not.toBeNull());
  return join(world.directory, "contents", world.e1().occurrences[0]!.session!.digest);
}

scenarios(import.meta.filename, begin, {
  "que um agente trabalha na Execução do processo E1": async ({ module, heard, e1 }) => {
    module().start();
    await module().workRuns.implement({ ...requestOf("r1", "u1"), allocation: "a1" });
    await vi.waitFor(() => expect(heard).toHaveLength(1));
    await vi.waitFor(() => expect(e1().occurrences[0]!.spent.costMicroUsd).toBe(10_000));
  },
  "ele vê a cópia do código e as skills dele": ({ orders }) => {
    expect(orders[0]!.views.map(({ from, at }) => [at, readdirSync(from).toSorted()])).toEqual([
      ["/workspace/checkout", [".git", "a.ts"]],
      ["/workspace/inputs/skills-builder", ["tdd"]],
    ]);
  },
  "ele entrega o resultado": async ({ result }) => {
    result.resolve();
    await flush();
  },
  "a entrega fica guardada, e ele espera vivo": async ({ e1, alive }) => {
    await vi.waitFor(() =>
      expect(e1().occurrences[0]!.delivery).toEqual({ number: 1, output: { alerts: [] } }),
    );
    expect(e1().invocations).toMatchObject([{ end: null }]);
    expect(alive()).toHaveLength(1);
  },
  "que o laço da Factory está parado": ({ pauseLoop }) => pauseLoop(),
  "o time interrompe E1": ({ setLevel }) => setLevel(1, "interrupted"),
  "o time retoma E1": ({ setLevel }) => setLevel(2, "free"),
  "a Instalação começa a parar": async ({ stop, module }) => {
    await stop();
    await module().installationChanges.changed();
  },
  "Recursos avisa que a Sandbox sumiu": async ({ sandboxSituation, module, e1 }) => {
    sandboxSituation.situations.set(e1().sandbox!.resource!, { kind: "ceased" });
    await module().resourceChanges.changed({ owner: { type: "work", unit: "u1" } });
  },
  "o agente para na mesma hora": async ({ e1, alive }) => {
    await flush();
    expect(alive()).toEqual([]);
    // Nothing but the order was done: nobody looked at the machine yet.
    expect(e1().invocations).toMatchObject([{ end: { at: expect.any(String) }, goneAt: null }]);
  },
  'a credencial do servidor "logs" some': ({ accessGrants }) =>
    void accessGrants.refused.set("logs-mcp", "not-provisioned"),
  "nenhum outro agente começa": async (world) => {
    await inTime(world, () => expect(world.e1().invocations).toMatchObject([{}, { turns: [] }]));
    expect(world.machine.processes.size).toBe(1);
  },
  'a Execução do processo E1 para, e diz que a credencial do servidor "logs" não está configurada':
    async (world) => {
      const fact = { code: "not-provisioned", text: "A credencial não está configurada." };
      const details = { kind: "resource", type: "mcp-server", name: "logs" };
      await inTime(world, () =>
        expect(world.e1().stops).toMatchObject([
          { causes: [{ code: "access-blocked", fact, details }] },
        ]),
      );
    },
  "o Controlador cai e parte de novo": async ({ restart }) => (await restart()).start(),
  "outro agente continua a conversa de onde ela parou": async (world) => {
    expect(await another(world)).toMatchObject({ context: { kind: "resumed", recovery: [] } });
    await vi.waitFor(() =>
      // The messages of the first one did not count again.
      expect(world.e1().occurrences[0]!.spent.costMicroUsd).toBe(20_000),
    );
  },
  "só um agente está vivo": ({ alive }) => {
    expect(alive()).toHaveLength(1);
  },
  "a conversa guardada some": async (world) => rmSync(await keptBy(world)),
  "a conversa guardada é alterada": async (world) => appendFileSync(await keptBy(world), " "),
  "outro agente começa de novo, avisado de que ela não foi encontrada": async (world) => {
    const recovery = [{ code: "session-missing" }];
    expect(await another(world)).toMatchObject({ context: { kind: "first", recovery } });
  },
  "outro agente começa de novo, avisado de que ela foi alterada": async (world) => {
    const recovery = [{ code: "session-altered" }];
    expect(await another(world)).toMatchObject({ context: { kind: "first", recovery } });
  },
});
