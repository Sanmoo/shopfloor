import { existsSync, readdirSync, readFileSync } from "node:fs";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { scenarios } from "@factory/shared/scenarios";
import { assert, expect, type TestContext, vi } from "vitest";
import { agentProcesses } from "../../src/adapters/agent-process/processes.ts";
import { agentSessions } from "../../src/adapters/agent-process/sessions.ts";
import type { AgentHost, CountedMessage } from "../../src/application/agent-port.ts";
import { spendMessages } from "../../src/domain/cessation.ts";
import { programsIn, spaceOf } from "../agent-space.ts";
import { type Task, testProgram } from "../doubles/agent-task.ts";
import { profile, working } from "../invocation.ts";
import { requestOf } from "../request.ts";
import { executionFor, secret } from "./execution.ts";

const sample = join(import.meta.dirname, "../samples/session.jsonl");

async function begin(t: TestContext) {
  const agentsIn = (deps: Parameters<typeof agentProcesses>[0]) => ({
    processes: agentProcesses(deps, { program: testProgram }),
    sessions: agentSessions(deps.directory),
  });
  const place = await executionFor(t, agentsIn);
  const { directory, log } = place;
  // The one of the Controller that falls. In production the agent dies with it, or a little later.
  const { processes, sessions } = agentsIn({ directory, log });
  t.onTestFinished(async () => {
    await processes.kill("i1", null);
  });
  place.definitionContent.keep(sampleDefinition());
  return {
    ...place,
    processes,
    sessions,
    messages: [] as readonly CountedMessage[],
    identity: null as Parameters<typeof processes.read>[1],
    /** Where the agent and the programs it began run. */
    space: "",
    command: undefined as Promise<unknown> | undefined,
    kept: () => readdirSync(join(directory, "contents")),
    e1: () => place.runs.find("r1")!,
  };
}

scenarios(import.meta.filename, begin, {
  "que um agente trabalha na Execução do processo E1, com um comando rodando na Sandbox": async (
    world,
  ) => {
    const { directory, runs, module, processes, sandboxOperation, sandboxSituation } = world;
    for (const [run, unit] of [
      ["r1", "u1"],
      ["r2", "u2"],
    ] as const)
      await module().workRuns.implement(requestOf(run, unit));
    const login = join(directory, "login");
    await mkdir(login);
    await writeFile(join(login, "settings.json"), secret);
    const agent = processes.create(
      {
        invocation: "i1",
        run: "r1",
        agent: { name: "builder", systemPrompt: null, tools: ["bash"], skills: [], mcp: [] },
        profile: { profile, credential: login, unavailable: null },
        delegates: [],
        result: {},
        hasPullRequest: false,
        retries: 0,
        views: [{ from: login, at: "/workspace/shop" }],
        workingDirectory: "/workspace/shop",
        toolOutputs: "/workspace/tool-outputs/i1",
        session: null,
      },
      {} as AgentHost,
    );
    const ready = await agent.ready;
    assert(ready.kind === "ready");
    world.identity = ready.identity;
    const task: Task = { do: "leave-grandchild" };
    await agent.turn({ kind: "correct", text: JSON.stringify(task) });
    world.space = spaceOf(ready.identity);
    const owner = { type: "work", unit: "u1" } as const;
    for (const id of ["g1", "g2"])
      await world.accessGrants.grant({ id, owner, items: [], restrictions: [] });
    sandboxOperation.open("sb1");
    sandboxSituation.situations.set("sb1", { kind: "alive" });
    runs.update("r1", (run) => working(run, { process: ready.identity }), [
      {
        kind: "call-started",
        invocation: "i1",
        number: 1,
        delegation: null,
        tool: "bash",
        at: "2026-12-30T10:00:00.000Z",
      },
    ]);
    world.command = sandboxOperation.run({
      resource: "sb1",
      id: "i1/1",
      invocation: null,
      argv: ["npm", "test"],
      cwd: "/workspace",
      seconds: 120,
      maxOutputBytes: 1000,
    });
  },
  "que ele deixou na máquina um programa que ignora os pedidos de parar": ({ space }) => {
    expect(programsIn(space)).toContain("sh");
  },
  "que a conversa dele já tem {int} mensagens, três delas de custo desconhecido, e a Factory só contou a primeira":
    async (world, count) => {
      const { directory, sessions, runs } = world;
      const folder = join(directory, "agents/i1/sessions/activity");
      await mkdir(folder, { recursive: true });
      await copyFile(sample, join(folder, "session.jsonl"));
      const read = await sessions.messages(sample);
      assert(read.kind === "read");
      expect(read.messages).toHaveLength(count);
      expect(read.messages.filter(({ costMicroUsd }) => costMicroUsd === null)).toHaveLength(3);
      world.messages = read.messages;
      const first = read.messages[0]!;
      const { session, id } = first;
      runs.update("r1", (run) => spendMessages(run, "0", [first]), [
        { kind: "message-counted", session, id },
      ]);
    },
  "o Controlador cai, com o agente ainda vivo": async ({ processes, identity, stop }) => {
    await stop();
    expect(await processes.read("i1", identity)).toBe("alive");
  },
  "que o registro de E2, que tem uma conversa guardada, não pode ser lido": async ({
    directory,
    database,
  }) => {
    await writeFile(join(directory, "contents/of-e2"), "the conversation");
    database.transaction((db) => db.run(`UPDATE runs SET document = '{' WHERE id = 'r2'`));
  },
  "o Controlador parte de novo": async ({ restart, clock, e1 }) => {
    (await restart()).start();
    await vi.waitFor(
      async () => {
        await clock.advance(250);
        expect(e1().invocations[0]!.commands).toBe("stopped");
      },
      { timeout: 8000, interval: 20 },
    );
  },
  "nada do agente roda mais nesta máquina": async ({ processes, identity, space, e1 }) => {
    expect(await processes.read("i1", identity)).toBe("gone");
    expect(programsIn(space)).toEqual([]);
    expect(e1().invocations[0]).toMatchObject({
      end: { cause: "controller-gone" },
      goneAt: expect.any(String),
      endedAt: expect.any(String),
    });
  },
  "o comando dele na Sandbox foi interrompido, e não rodou de novo": async ({ command, runs }) => {
    expect(await command).toMatchObject({ kind: "interrupted" });
    expect(runs.callsOf("i1")).toMatchObject([{ number: 1, tool: "bash", endedAt: null }]);
  },
  "a Factory guarda a conversa dele uma vez, inteira": ({ directory, kept, e1, messages }) => {
    const { session } = e1().occurrences[0]!;
    expect(session?.session).toBe(messages[0]!.session);
    expect(kept()).toEqual([session?.digest]);
    const file = readFileSync(join(directory, "contents", session!.digest), "utf8");
    expect(file).toBe(readFileSync(sample, "utf8"));
  },
  "o custo de cada mensagem foi contado uma vez": ({ e1, messages, runs }) => {
    const { costMicroUsd, unknownMessages } = e1().occurrences[0]!.spent;
    const costs = messages.map((message) => message.costMicroUsd);
    expect(costMicroUsd).toBe(costs.reduce<number>((total, cost) => total + (cost ?? 0), 0));
    expect(unknownMessages).toBe(costs.filter((cost) => cost === null).length);
    expect(runs.uncounted(messages)).toEqual([]);
  },
  "nenhum acesso a uma credencial continua aberto": ({ accessGrants }) => {
    expect([...accessGrants.granted]).toEqual([]);
  },
  "a pasta do agente não existe mais": ({ directory }) => {
    expect(existsSync(join(directory, "agents/i1"))).toBe(false);
  },
  "a mesma Tentativa continua": ({ e1 }) => {
    expect(e1()).toMatchObject({ occurrences: [{ attempt: 2, isAttemptOpen: true }], stops: [] });
  },
  "a conversa guardada de E2 continua lá": ({ kept }) => {
    expect(kept()).toContain("of-e2");
  },
});
