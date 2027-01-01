import { existsSync, readdirSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { scenarios } from "@factory/shared/scenarios";
import { assert, expect, type TestContext } from "vitest";
import type { CountedMessage } from "../../src/application/agent-port.ts";
import { programsIn, spaceOf } from "../agent-space.ts";
import { requestOf } from "../request.ts";
import { realAgentsFor } from "./real-agent.ts";

const sample = join(import.meta.dirname, "../samples/session.jsonl");

async function begin(t: TestContext) {
  const place = await realAgentsFor(t);
  /** The programs of the first agent that still ran when each one was created. */
  const beside: string[][] = [];
  place.witness.creates = () => void beside.push(world.space ? programsIn(world.space) : []);
  const world = {
    ...place,
    messages: [] as readonly CountedMessage[],
    /** Where the first agent and the programs it began run. */
    space: "",
    first: () => place.e1().invocations[0]!,
    kept: () => readdirSync(join(place.directory, "contents")),
    beside,
  };
  return world;
}

scenarios(import.meta.filename, begin, {
  "que um agente trabalha na Execução do processo E1, com um comando rodando na Sandbox": async (
    world,
  ) => {
    const { inTime, e1, runs, ran } = world;
    await world.start([
      [{ do: "talk", untold: 2 }, { do: "leave-grandchild" }, { do: "bash", command: "npm test" }],
      // The next one stays in its first turn too, however slow this machine is.
      [{ do: "bash", command: "npm run build" }],
    ]);
    await inTime(() => {
      const [agent] = e1().invocations;
      expect(agent && runs.callsOf(agent.id)).toHaveLength(1);
      // The call is recorded before the command gets to the sandbox.
      expect(ran).toHaveLength(1);
    });
    world.space = spaceOf(world.first().process!);
  },
  "que ele deixou na máquina um programa que ignora os pedidos de parar": ({ space }) => {
    expect(programsIn(space)).toContain("sh");
  },
  "que a conversa dele já tem {int} mensagens, três delas de custo desconhecido, e a Factory ainda não contou as duas últimas":
    async (world, count) => {
      const read = await world.sessions.messages(sample);
      assert(read.kind === "read");
      expect(read.messages).toHaveLength(count);
      expect(read.messages.filter(({ costMicroUsd }) => costMicroUsd === null)).toHaveLength(3);
      expect(world.runs.uncounted(read.messages)).toEqual(read.messages.slice(-2));
      world.messages = read.messages;
    },
  "o Controlador cai, com o agente ainda vivo": async ({ module, processes, first }) => {
    await module().stop();
    expect(await processes.read(first().id, first().process)).toBe("alive");
  },
  "que o registro de E2, que tem uma conversa guardada, não pode ser lido": async (world) => {
    await world.module().workRuns.implement(requestOf("r2", "u2"));
    await writeFile(join(world.directory, "contents/of-e2"), "the conversation");
    world.damage("r2");
  },
  "o Controlador parte de novo": async ({ restart, inTime, first }) => {
    (await restart()).start();
    await inTime(() => expect(first().commands).toBe("stopped"));
  },
  "nada do agente roda mais nesta máquina": async ({ processes, first, space }) => {
    const { id, process, ...ended } = first();
    expect(await processes.read(id, process)).toBe("gone");
    expect(programsIn(space)).toEqual([]);
    expect(ended).toMatchObject({
      end: { cause: "controller-gone" },
      goneAt: expect.any(String),
      endedAt: expect.any(String),
    });
  },
  "o comando dele na Sandbox foi interrompido, e não rodou de novo": async ({
    ran,
    first,
    runs,
  }) => {
    const { id } = first();
    const commands = ran.map((each) => each.id).filter((each) => each.startsWith(id));
    expect(commands).toEqual([`${id}/1`]);
    expect(await ran[0]!.answer).toMatchObject({ kind: "interrupted" });
    expect(runs.callsOf(id)).toMatchObject([{ number: 1, tool: "bash", endedAt: null }]);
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
  "nenhum acesso dele a uma credencial continua aberto": ({ accessGrants, first }) => {
    expect(first().grants).not.toEqual([]);
    expect(first().grants.filter((grant) => accessGrants.granted.has(grant))).toEqual([]);
  },
  "a pasta do agente não existe mais": ({ directory, first }) => {
    expect(existsSync(join(directory, "agents", first().id))).toBe(false);
  },
  "só depois disso outro agente começou, na mesma Tentativa, e continua a conversa": async (
    world,
  ) => {
    const { inTime, born, beside, e1, first } = world;
    await inTime(() => expect(e1().invocations[1]?.turns).toHaveLength(1));
    expect(born.map(({ session }) => session)).toEqual([null, { file: expect.any(String) }]);
    expect(beside).toEqual([[], []]);
    const [, second] = e1().invocations;
    expect(second!.beganAt >= first().endedAt!).toBe(true);
    expect(e1().occurrences).toMatchObject([{ attempt: 1, isAttemptOpen: true }]);
    expect(e1().stops).toEqual([]);
  },
  "a conversa guardada de E2 continua lá": ({ kept }) => {
    expect(kept()).toContain("of-e2");
  },
});
