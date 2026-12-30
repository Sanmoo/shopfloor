import { readdir, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { usedFunctions } from "@factory/cli/module";
import { viewsStandIn } from "@factory/queries/api-test/views";
import { expect, test } from "vitest";
import { callController } from "../src/client.ts";
import { example, installationFor } from "./installation.ts";
import { installedFor } from "./installed.ts";

test("the server exposes what the CLI calls, and nothing else", async (t) => {
  const { clock, socket, live } = await installationFor(t);
  const answered: string[] = [];
  const code = await live({}, async (administration, definition) => {
    const views = viewsStandIn();
    const all = Object.entries({ ...administration, ...definition, views }).flatMap(
      ([subject, contract]) => {
        const words = subject.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
        return Object.keys(contract).map((operation) => `${words}.${operation}`);
      },
    );
    for (const name of all) {
      // An act without its argument breaks before it does anything.
      const call = callController({ socket, release: "0.1.0", clock, seconds: 30 }, name);
      const reason = await call.then(
        () => "answered",
        (error: { reason: string }) => error.reason,
      );
      if (reason !== "not-exposed") answered.push(name);
    }
  });
  expect(code).toBe(0);
  expect(answered.toSorted()).toEqual([
    "configuration-application.apply",
    "configuration-application.check",
    "definition-application.apply",
    "definition-application.check",
    "epoch.current",
    "installation-control.closeRecords",
    "installation-control.reopenRecords",
    "installation-control.stop",
    "views.configuration",
    "views.configurationHistory",
    "views.definition",
    "views.definitionHistory",
    "views.quota",
    "views.status",
  ]);
  expect(usedFunctions.toSorted()).toEqual(answered.toSorted());
});

const identity = /^Identidade do comando: 1-[0-9a-f-]{36}\n$/;

test("without a Controller, each line runs in a process of its own", async (t) => {
  const { root, run } = await installedFor(t);
  const setup = await run("factory setup").ended();
  expect(setup).toMatchObject({ code: 0, err: "" });
  expect(setup.out).toContain(`Criado em \`${root}\`: credentials.\nJá existia: config.yaml.\n`);
  // What it compiled stays there, and the next ones open sooner.
  expect(await readdir(join(root, "releases/0.1.0"))).toContain(".compile-cache");
  const applied = await run("factory config apply").ended();
  expect(applied).toMatchObject({ code: 0, err: expect.stringMatching(identity) as string });
  expect(applied.out).toMatch(/^Aplicado\. A Configuração vigente é a revisão 1\.\n/);

  const history = await run("factory config --history").ended();
  expect(history).toMatchObject({ code: 0, err: "" });
  expect(history.out).toContain(` ${userInfo().username}\n`);
});

test("with a Controller, it answers each line, until the one that stops it", async (t) => {
  const { run } = await installedFor(t);
  const controller = run("factory run");
  await controller.hasSaid("controller-started");
  const status = await run("factory status").ended();
  expect(status).toMatchObject({ code: 0, err: "" });
  expect(status.out).toContain(" 0.1.0\n");
  const stopped = await run("factory stop").ended();
  expect(stopped).toMatchObject({ code: 0, err: expect.stringMatching(identity) as string });
  expect(stopped.out).toMatch(/^A parada começou\. /);
  expect(await controller.ended()).toMatchObject({ code: 0, out: "" });
});

test("a long view goes out whole", async (t) => {
  const { root, run } = await installedFor(t);
  const providers = Array.from(
    { length: 700 },
    (_, index) => `  - { name: p${index}, type: lizard, capacity: 0, key: k, project: p }\n`,
  );
  await writeFile(join(root, "config.yaml"), example + providers.join(""));
  expect(await run("factory config apply").ended()).toMatchObject({ code: 0 });

  const { code, out } = await run("factory config").ended();
  expect(code).toBe(0);
  // More than a pipe holds.
  expect(out.length).toBeGreaterThan(65_536);
  // The last field of the file.
  expect(out).toMatch(/\nversion +1\n/);
});

test("nobody reads what a line says: its code is the same", async (t) => {
  const { run } = await installedFor(t);
  for (const { line, code } of [
    { line: "factory config check", code: 0 },
    { line: "factory stop", code: 2 },
  ]) {
    const { stopReading, ended } = run(line);
    stopReading();
    expect(await ended()).toMatchObject({ code });
  }
});

test("with a Controller that is stuck, nothing is sent", async (t) => {
  const { run } = await installedFor(t);
  const controller = run("factory run");
  await controller.hasSaid("controller-started");
  controller.send("SIGSTOP");

  // The same clock, a hundred times faster.
  const before = `
    import timers from "node:timers/promises";
    import { syncBuiltinESMExports } from "node:module";
    const wait = timers.setTimeout;
    timers.setTimeout = (ms, ...others) => wait(ms / 100, ...others);
    syncBuiltinESMExports();
  `;
  for (const line of ["factory stop", "factory status"]) {
    expect(await run(line, { before }).ended()).toMatchObject({
      code: 3,
      out: "",
      err: `O Controlador está com a Instalação (processo ${controller.pid}), mas não respondeu em 5 s. Nada foi enviado. Ele pode estar partindo: repita. Se continuar assim, leia o registro dele.\n`,
    });
  }
});
