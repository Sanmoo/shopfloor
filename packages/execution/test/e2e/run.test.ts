import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { scenarios } from "@factory/shared/scenarios";
import { assert, expect } from "vitest";
import { sampleOutcomes } from "../../api-test/publish-activity.ts";
import { onceOnly } from "../once-only.ts";
import { instant, secret } from "./execution.ts";
import { realAgentsFor } from "./real-agent.ts";

const sample = join(import.meta.dirname, "../samples/session.jsonl");
const output = { title: "Soma dois números", body: "Closes #41", alerts: ["Falta o changelog."] };
const complaint = "Error: something that only the Controller may know";

type World = Awaited<ReturnType<typeof realAgentsFor>>;
const situation = async ({ module }: World) => {
  const answer = await module().runSituation.read({ run: "r1" });
  assert(answer.kind === "known");
  return answer;
};
const history = async ({ module }: World) => {
  const answer = await module().runHistory.read({ unit: "u1" });
  assert(answer.kind === "read" && answer.runs[0]?.unreadable === false);
  return answer.runs[0];
};

scenarios(import.meta.filename, realAgentsFor, {
  "que um agente trabalha na Execução do processo E1, com um comando rodando na Sandbox": async (
    world,
  ) => {
    await world.start([
      [
        { do: "talk", untold: 2 },
        { do: "bash", command: "npm test" },
        { do: "deliver", output: { ...output, title: 1 } },
      ],
      [{ do: "deliver", output }],
    ]);
    await world.inTime(async () => {
      const { occurrences } = await history(world);
      expect(occurrences[0]!.attempts[0]!.invocations[0]!.calls).toHaveLength(1);
    });
  },
  "o time vê a atividade em curso, com o comando e o que ela gastou até ali": async (world) => {
    const now = await situation(world);
    expect(now).toMatchObject({
      state: "open",
      occurrences: [{ step: "build", state: "in-progress", delay: null }],
      stops: [],
      native: [],
    });
    expect(now.spent.costMicroUsd).toBeGreaterThan(0);
    const until = await history(world);
    expect(until).toMatchObject({ state: "open", finishedAt: null, spent: now.spent });
    const { invocations } = until.occurrences[0]!.attempts[0]!;
    expect(invocations).toMatchObject([
      {
        turns: [{ to: null }],
        end: null,
        calls: [{ tool: "bash", count: 1 }],
        session: { session: null, code: null },
      },
    ]);
  },
  "o comando termina, e o agente entrega um resultado fora do formato": ({
    change,
    e1,
    endCommands,
  }) => {
    change.commitIn(e1().sandbox!.resource!, { "a.ts": "of the agent" });
    endCommands();
  },
  "o mesmo agente ouve o que está errado, e entrega de novo": async (world) => {
    await world.inTime(() => expect(world.publishing.requests).toHaveLength(1));
    expect(world.born).toHaveLength(1);
    // The order says where each credential is, and never what it is.
    expect(JSON.stringify(world.born)).not.toContain(secret);
    expect(world.publishing.requests).toMatchObject([{ title: output.title, body: output.body }]);
  },
  "o time vê o resultado aceito, e o PR sendo publicado": async (world) => {
    expect(await situation(world)).toMatchObject({
      state: "open",
      occurrences: [
        { step: "build", state: "done" },
        { step: "publish", state: "in-progress", delay: null },
      ],
      native: [{ operation: "publish", answer: "under-way" }],
    });
  },
  "a Engenharia abre o PR": async ({ publishing, module }) => {
    const { unit, run, position, attempt } = publishing.requests.at(-1)!;
    const activity = { unit, run, position, attempt };
    const answer = publishing.change(activity, sampleOutcomes.done);
    await module().nativeAnswers.published({ ...activity, answer });
  },
  "Condução e Engenharia ouvem que E1 concluiu": async (world) => {
    const { steering, engineering } = world.endings;
    await world.inTime(() => {
      expect(steering.received).toMatchObject([{ kind: "concluded" }]);
      expect(engineering.received).toEqual(steering.received);
    });
    expect(world.steering.received).toMatchObject([{ kind: "environmentReleased" }]);
  },
  "o histórico mostra uma Tentativa só, com as duas Vezes do agente e o resultado como ele o escreveu":
    async (world) => {
      const over = await history(world);
      const now = await situation(world);
      const { at: finishedAt } = world.endings.steering.received[0]!;
      expect(over).toMatchObject({ state: "concluded", startedAt: instant, finishedAt });
      // What comes next is due as soon as the result is accepted.
      expect(now.occurrences.map(({ since }) => since)).toEqual(
        over.occurrences.map(({ acceptedAt }) => acceptedAt),
      );
      expect([now.state, now.spent]).toEqual([over.state, over.spent]);
      expect(over.spent).toEqual(world.endings.steering.received[0]!.spent);
      // The two that the agent never told are in its conversation.
      expect(over.spent.unknownMessages).toBe(3);
      const [build, publish] = over.occurrences;
      expect(build).toMatchObject({ state: "done", result: output });
      expect(build!.attempts).toMatchObject([
        {
          number: 1,
          invocations: [
            {
              turns: [{ to: expect.any(String) }, { to: expect.any(String) }],
              end: "delivered",
              calls: [
                { tool: "bash", count: 1 },
                { tool: "deliverResult", count: 2 },
              ],
              session: { session: expect.any(String), code: null },
            },
          ],
        },
      ]);
      expect(publish).toMatchObject({ state: "done", result: {}, attempts: [{ invocations: [] }] });
    },
  "em disco sobra só a Sessão dele, que o time consegue copiar": async (world) => {
    const { directory, module } = world;
    const names = (folder: string) => readdirSync(join(directory, folder));
    await world.inTime(() => expect(names("harness")).toEqual([]));
    expect(names("agents")).toEqual([]);
    expect(names("contents")).toHaveLength(1);
    const { session } = (await history(world)).occurrences[0]!.attempts[0]!.invocations[0]!.session;
    const into = join(directory, "copy.jsonl");
    const copied = await module().runSessions.copy({ session: session!, into });
    expect(copied).toEqual({ kind: "copied" });
    expect(readFileSync(into, "utf8")).toBe(readFileSync(sample, "utf8"));
  },

  "que o agente de E1 escreve um texto na saída de erro, e o processo dele termina": (world) =>
    world.start([[{ do: "complain-and-die", text: complaint }]], onceOnly(sampleDefinition())),
  "E1 para, porque o agente parou sem entregar o resultado": async (world) => {
    await world.inTime(async () => {
      const { occurrences, stops } = await situation(world);
      expect(occurrences).toMatchObject([{ state: "stopped" }]);
      expect(stops).toMatchObject([
        { causes: [{ code: "attempts-exhausted", fact: { code: "agent-ended" } }] },
      ]);
    });
  },
  "o texto que ele escreveu está no log do Controlador, e em nada do que o time lê": async (
    world,
  ) => {
    const { log, module, database, steering } = world;
    expect(JSON.stringify(log.mock.calls)).toContain(complaint);
    const { safeStop, recordsClosure, executionFailures } = module();
    const read = [
      await situation(world),
      await history(world),
      await safeStop.check(),
      await recordsClosure.check(),
      await executionFailures.list(),
      steering.received,
      database.read.all("SELECT * FROM runs"),
    ];
    expect(JSON.stringify(read)).not.toContain(complaint);
  },
});
