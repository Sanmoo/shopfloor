import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { controlledClock } from "@factory/shared/controlled-clock";
import { scenarios } from "@factory/shared/scenarios";
import { assert, expect, type TestContext } from "vitest";
import { openInstallation } from "../../src/module.ts";
import { temporaryFolder } from "./folder.ts";

async function begin(t: TestContext) {
  const root = await temporaryFolder(t);
  const clock = controlledClock("2026-12-24T10:00:00.000Z");
  /** As another process would: nothing of who has the lock is in memory. */
  const open = () => openInstallation({ root, release: "0.1.0", clock });
  type Answer = Awaited<ReturnType<ReturnType<typeof open>["lock"]>>;
  return {
    t,
    folder: join(root, "run"),
    file: join(root, "run", "controller.lock"),
    open,
    /** What each one got. */
    controller: undefined as Answer | undefined,
    cli: undefined as Answer | undefined,
    program: undefined as ChildProcess | undefined,
  };
}

scenarios(import.meta.filename, begin, {
  "que o Controlador tem a trava": async (world) => {
    world.controller = await world.open().lock("controller");
  },
  "que ele iniciou um programa, que continua aberto": (world) => {
    // It ends when its input does.
    const program = spawn("cat");
    world.t.onTestFinished(async () => {
      program.stdin.end();
      await once(program, "exit");
    });
    world.program = program;
  },

  "a CLI pede a trava": async (world) => {
    world.cli = await world.open().lock("cli");
  },
  "o Controlador solta a trava": ({ controller }) => {
    assert(controller?.kind === "held");
    controller.release();
  },

  "ela é recusada e fica sabendo que o Controlador tem a trava, e em qual processo": ({ cli }) => {
    expect(cli).toEqual({ kind: "busy", holder: "controller", pid: process.pid });
  },
  "ela recebe a trava, com aquele programa ainda aberto": ({ t, cli, program }) => {
    expect(cli).toMatchObject({ kind: "held" });
    assert(cli?.kind === "held");
    t.onTestFinished(() => cli.release());
    expect(program!.exitCode).toBe(null);
  },
  "o arquivo da trava diz que ela é da CLI, e em qual processo": async ({ file }) => {
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ holder: "cli", pid: process.pid });
  },
  "só o dono da Instalação tem acesso à pasta e ao arquivo da trava": async ({ folder, file }) => {
    expect((await stat(folder)).mode & 0o777).toBe(0o700);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  },
});
