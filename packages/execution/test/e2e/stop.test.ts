import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext, vi } from "vitest";
import { isSandboxFree } from "../../src/domain/cessation.ts";
import { mustCease, type Restriction } from "../../src/domain/recording.ts";
import type { AgentHost } from "../../src/application/agent-port.ts";
import { flush, orderOf } from "../application/ceasing.ts";
import { agentMachine, diskFiles } from "../doubles/agent-machine.ts";
import { working } from "../invocation.ts";
import { instant, startedExecutionFor } from "./execution.ts";

async function begin(t: TestContext) {
  const machines: ReturnType<typeof agentMachine>[] = [];
  const place = await startedExecutionFor(t, ({ directory }) => {
    machines[0] ??= agentMachine(() => [{ hang: true }], { files: diskFiles, directory });
    return machines[0].agents();
  });
  const { runs } = place;
  place.sandboxSituation.situations.set("sb1", { kind: "alive" });
  const command = Promise.withResolvers<void>();
  return {
    ...place,
    command,
    machine: machines[0]!,
    e1: () => runs.find("r1")!,
    restriction: () => {
      let found: Restriction | undefined;
      runs.update("r1", (run, restriction) => {
        found = restriction;
        return run;
      });
      return found!;
    },
  };
}
type World = Awaited<ReturnType<typeof begin>>;

/** Without the clock: who gave the order woke the loop. */
const ends = async ({ e1, machine, recorded }: World) => {
  await recorded(() => expect(e1().invocations[0]!.commands).toBe("stopped"));
  expect(machine.processes.get("i1")!.isAlive).toBe(false);
};
scenarios(import.meta.filename, begin, {
  "que um agente trabalha na Execução do processo E1": async ({ machine }) => {
    machine.agents().processes.create(orderOf(null), {} as AgentHost);
  },
  "que o Controlador está rodando, sem nada a fazer agora": async ({ module, runs }) => {
    module().start();
    // The loop looks once, and sleeps.
    await flush();
    // Only now, or the loop would take it for one that a fall cut.
    runs.update("r1", (run) => working(run));
  },
  "que o processo do agente não termina, nem à força": ({ machine }) => {
    machine.processes.get("i1")!.isStuck = true;
  },
  "a Instalação começa a parar": async ({ stop, module }) => {
    await stop();
    await module().installationChanges.changed();
  },
  "a parada espera por «O processo do agente ainda não terminou.»": async ({ module }) => {
    expect(await module().safeStop.check()).toMatchObject({
      kind: "pending",
      items: [{ cause: "O processo do agente ainda não terminou." }],
    });
  },
  "o processo do agente enfim termina": ({ machine }) => {
    Object.assign(machine.processes.get("i1")!, { isStuck: false, isAlive: false });
  },
  "a parada não espera mais nada": async ({ module, clock }) => {
    const begun = clock.elapsed();
    await vi.waitFor(
      async () => {
        await clock.advance(250);
        expect(await module().safeStop.check()).toEqual({ kind: "confirmed" });
      },
      { timeout: 8000, interval: 20 },
    );
    // The order woke the loop, which alone would look only in 60 s.
    expect(clock.elapsed() - begun).toBeLessThan(10_000);
  },
  "a mesma Tentativa continua": async ({ e1 }) => {
    expect(e1()).toMatchObject({
      occurrences: [{ attempt: 2, isAttemptOpen: true }],
      invocations: [{ end: { cause: "installation" } }],
      stops: [],
    });
  },
  "o time interrompe E1": async ({ module }) => {
    const order = { run: "r1", version: 1, level: "interrupted" } as const;
    expect(await module().runControl.setLevel(order)).toEqual({ kind: "set" });
  },
  "o agente termina na mesma hora": ends,
  "a Instalação para e parte de novo": async ({ stop, module, restart, restriction }) => {
    await stop();
    await module().installationChanges.changed();
    expect(restriction()).toEqual({ start: true, finish: true });
    await restart();
    // Administration tells it of the start too.
    await module().installationChanges.changed();
  },
  "a Instalação não segura mais nada, e E1 continua interrompida": ({ e1, restriction }) => {
    expect(restriction()).toEqual({ start: false, finish: false });
    expect(mustCease(e1(), restriction())).toBe(true);
    expect(e1().level).toEqual({ version: 1, level: "interrupted" });
  },
  "Recursos avisa que a Sandbox de E1 sumiu": async ({ sandboxSituation, module }) => {
    sandboxSituation.situations.set("sb1", { kind: "ceased" });
    await module().resourceChanges.changed({ owner: { type: "work", unit: "u1" } });
  },
  "a Tentativa falhou, e a próxima não usa aquela Sandbox": ({ e1 }) => {
    expect(e1()).toMatchObject({
      occurrences: [{ attempt: 2, isAttemptOpen: false }],
      invocations: [{ end: { cause: "sandbox-lost" } }],
      stops: [],
    });
    expect(isSandboxFree(e1())).toBe(false);
  },
  "que um comando do agente demora a parar na Sandbox": async ({
    runs,
    sandboxOperation,
    command,
    change,
  }) => {
    // Engineering knows the unit since the first attempt.
    const first = { unit: "u1", run: "r1", position: "0", attempt: 1 };
    await change.effectiveDeclaration({ ...first, request: 1 });
    await change.prepare({ ...first, sandbox: "sb0", mayModify: true });
    const call = { invocation: "i1", number: 1, delegation: null, tool: "bash", at: instant };
    runs.update("r1", (run) => run, [{ kind: "call-started", ...call }]);
    sandboxOperation.interrupt = async () => {
      await command.promise;
      return { kind: "stopped" };
    };
  },
  "o time retoma E1, com o processo do agente já encerrado": async ({ e1, module, recorded }) => {
    await recorded(() => expect(e1().invocations[0]!.endedAt).not.toBeNull());
    const order = { run: "r1", version: 2, level: "free" } as const;
    expect(await module().runControl.setLevel(order)).toEqual({ kind: "set" });
  },
  "nada começa na Sandbox": async ({ e1, recorded }) => {
    await recorded(() =>
      expect(e1().occurrences[0]!.delay?.reason).toEqual({
        code: "earlier-commands-ending",
        text: "Um comando do agente anterior ainda não terminou. A Factory continua conferindo.",
      }),
    );
  },
  "o comando enfim para": ({ command }) => command.resolve(),
  // Without the clock: the end of the command woke the loop.
  "a mesma Tentativa volta a andar na mesma hora": async ({ e1, recorded }) => {
    await recorded(() => expect(e1().occurrences[0]!.code).not.toBeNull());
    expect(e1().occurrences[0]).toMatchObject({ attempt: 2, isAttemptOpen: true });
  },
});
