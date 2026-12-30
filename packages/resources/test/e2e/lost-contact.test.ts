import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { scenarios } from "@factory/shared/scenarios";
import { beforeAll, expect, type TestContext, vi } from "vitest";
import type { SandboxTransport } from "../../src/adapters/sandbox-transport.ts";
import type { SandboxOperation } from "../../src/api/sandbox-operation.ts";
import { builtProgram } from "../sandbox.ts";
import { expectNothingLeft, letGo, operable } from "./operable.ts";

beforeAll(async () => {
  await builtProgram();
}, 120_000);

type Request = Parameters<SandboxTransport["exchange"]>[0];
type Ran = Awaited<ReturnType<SandboxOperation["run"]>>;
const isRun = (request: Request) => "text" in request && request.text.includes('"op":"run"');
const appears = (path: string) => vi.waitFor(() => expect(existsSync(path)).toBe(true), 5000);

async function begin(t: TestContext) {
  const change: Partial<SandboxTransport> = {};
  const place = await operable(t, change);
  const { resource, inside } = place;
  return {
    ...place,
    change,
    /** How long after the first one each request of the command left. */
    asked: [] as number[],
    answer: undefined as Ran | undefined,
    /** The network lets the late request go on. */
    letIn: Promise.withResolvers<void>(),
    running: [] as Promise<Ran>[],
    /** Each one writes a line in a file with its name when it begins. */
    commandOf: (id: string, script: string) => ({
      resource,
      id,
      invocation: "i1",
      argv: ["sh", "-c", `echo ran >> ${id}; ${script}`],
      cwd: "/workspace",
      seconds: 600,
      maxOutputBytes: 1000,
    }),
    fileOf: (id: string) => join(inside.root, "workspace", id),
  };
}
type World = Awaited<ReturnType<typeof begin>>;

const c42 = "until test -e /tmp/go; do sleep 0.01; done; echo passed";

/** The network falls after the command begins, and is back that long after. The command ends only then. */
async function runWithoutNetwork(world: World, seconds: number) {
  const { change, inside, asked, module, commandOf, fileOf } = world;
  const { clock, transport, root } = inside;
  const begun = clock.elapsed();
  let cut: Promise<unknown> | undefined;
  change.exchange = async (request, waitSeconds) => {
    if (!isRun(request)) return await transport.exchange(request, waitSeconds);
    asked.push((clock.elapsed() - begun) / 1000);
    cut ??= transport.exchange(request, waitSeconds);
    await appears(fileOf("c42"));
    if (clock.elapsed() - begun < seconds * 1000) throw new Error("the connection fell");
    await writeFile(join(root, "tmp/go"), "");
    return await transport.exchange(request, waitSeconds);
  };
  world.answer = await module.sandboxOperation.run(commandOf("c42", c42));
  if (existsSync(join(root, "tmp/go"))) await cut;
}

scenarios(import.meta.filename, begin, {
  "que W1 usa uma Sandbox": async ({ module, resource }) => {
    const { kind } = await module.sandboxSituation.read({ resource });
    if (kind !== "alive") throw new Error(kind);
  },
  "que Execução mandou rodar nela um comando, e a rede atrasa o pedido": (world) => {
    const { change, inside, letIn, module, commandOf } = world;
    change.exchange = async (request, waitSeconds) => {
      if (isRun(request)) await letIn.promise;
      return await inside.transport.exchange(request, waitSeconds);
    };
    world.running.push(module.sandboxOperation.run(commandOf("c43", "")));
  },
  "que dois comandos, c50 e c51, rodam nela": async (world) => {
    const { module, commandOf, fileOf } = world;
    for (const id of ["c50", "c51"]) {
      world.running.push(module.sandboxOperation.run(commandOf(id, "exec sleep 600")));
      await appears(fileOf(id));
    }
  },

  "Execução roda nela um comando, e a rede cai por {int} segundos no meio dele": runWithoutNetwork,
  "Execução roda nela um comando, e a rede cai no meio dele": (world) =>
    runWithoutNetwork(world, Number.POSITIVE_INFINITY),
  "a rede volta, e Execução pede o mesmo comando": async (world) => {
    const { change, inside, module, commandOf } = world;
    delete change.exchange;
    await writeFile(join(inside.root, "tmp/go"), "");
    world.answer = await module.sandboxOperation.run(commandOf("c42", c42));
  },
  "o time interrompe o Trabalho, e a ordem chega primeiro": async ({ module, resource }) => {
    const answer = await module.sandboxOperation.interrupt({ resource, id: "c43" });
    if (answer.kind !== "stopped") throw new Error(answer.kind);
  },
  "o pedido atrasado chega": async (world) => {
    world.letIn.resolve();
    world.answer = await world.running[0];
  },
  "os dois lados caem, e o Controlador parte de novo": async (world) => {
    await world.inside.fall();
    // Nobody hears the answers of the Controller that fell.
    await Promise.all(world.running);
    world.module = await world.open();
  },
  "ninguém mais precisa da Sandbox": (world) => letGo(world, world.resource),

  "a Factory insiste, e espera {int}, {int} e {int} segundos entre uma vez e outra": (
    { asked },
    first,
    second,
    third,
  ) => {
    const waits = asked.slice(1).map((at, i) => at - asked[i]!);
    expect(waits).toEqual([first, second, third]);
  },
  "responde a Execução que não alcança a Sandbox": ({ answer }) => {
    expect(answer).toEqual({ kind: "unreachable" });
  },
  "recebe a resposta do comando, que terminou sem erro e rodou uma vez só": async ({
    answer,
    fileOf,
  }) => {
    const stdout = new TextEncoder().encode("passed\n");
    expect(answer).toMatchObject({ kind: "finished", exitCode: 0, stdout });
    expect(await readFile(fileOf("c42"), "utf8")).toBe("ran\n");
  },
  "o comando não roda": ({ answer, fileOf }) => {
    expect(answer).toMatchObject({ kind: "interrupted" });
    expect(existsSync(fileOf("c43"))).toBe(false);
  },
  "c50, mandado interromper, responde que está parado": async ({ module, resource }) => {
    const answer = await module.sandboxOperation.interrupt({ resource, id: "c50" });
    expect(answer).toEqual({ kind: "stopped" });
  },
  "c51, pedido de novo, responde que se perdeu, sem rodar outra vez": async (world) => {
    const { module, commandOf, fileOf } = world;
    const answer = await module.sandboxOperation.run(commandOf("c51", "exec sleep 600"));
    expect(answer).toEqual({ kind: "lost" });
    expect(await readFile(fileOf("c51"), "utf8")).toBe("ran\n");
  },
  "nada do que os dois começaram ainda roda na Sandbox": async ({ module, commandOf }) => {
    const look = { ...commandOf("look", ""), argv: ["pgrep", "-x", "sleep"] };
    expect(await module.sandboxOperation.run(look)).toMatchObject({
      kind: "finished",
      exitCode: 1,
    });
  },
  "a conta do Provedor fica vazia, e nada fica rodando": async ({ world, inside }) => {
    await expectNothingLeft(world, [inside]);
  },
});
