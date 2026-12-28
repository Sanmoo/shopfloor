import { writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { usedFunctions } from "@factory/cli/module";
import { systemClock } from "@factory/shared/clock";
import { assert, expect, test, vi } from "vitest";
import { callController, isAttending } from "../src/client.ts";
import type { AnyContracts } from "../src/exposed.ts";
import { modules } from "../src/modules.ts";
import { example, installationFor } from "./installation.ts";
import { installedFor } from "./installed.ts";

test("the server exposes what the CLI calls, and nothing else", async (t) => {
  const { clock, socket, live } = await installationFor(t);
  const answered: string[] = [];
  const code = await live({}, async (administration) => {
    const all = Object.entries(administration).flatMap(([subject, contract]) => {
      const words = subject.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
      return Object.keys(contract).map((operation) => `${words}.${operation}`);
    });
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
    "epoch.current",
    "installation-control.closeRecords",
    "installation-control.reopenRecords",
    "installation-control.stop",
  ]);
  expect(usedFunctions.toSorted()).toEqual(answered.toSorted());
});

const identity = /^Identidade do comando: 1-[0-9a-f-]{36}\n$/;

test("each line runs in a process of its own, without a Controller and then with it", async (t) => {
  const { root, socket, open, run } = await installedFor(t);
  await writeFile(join(root, "config.yaml"), example.replace("acme/", ""));
  const setup = await run("factory setup").ended();
  expect(setup).toMatchObject({ code: 0, err: "" });
  expect(setup.out).toMatch(/^Criado: credentials\.\nJá existia: config\.yaml\.\n/);
  expect(await run("factory config apply").ended()).toMatchObject({ code: 2, err: "" });
  expect(await run("factory config aply").ended()).toMatchObject({ code: 2, out: "" });

  await writeFile(join(root, "config.yaml"), example);
  const applied = await run("factory config apply").ended();
  expect(applied).toMatchObject({ code: 0, err: expect.stringMatching(identity) as string });
  expect(applied.out).toMatch(/^Aplicado\. A Configuração vigente é a revisão 1\.\n/);

  const revisions = { ...modules, exposed: ["configuration-view.revisions"] };
  const opened = await open("read", { modules: revisions });
  assert(opened.kind === "open");
  const { configurationView } = opened.contracts as unknown as AnyContracts;
  const { username: author } = userInfo();
  expect(await configurationView!["revisions"]!()).toMatchObject({ revisions: [{ author }] });
  await opened.close();

  const controller = run("factory run");
  const attends = () => isAttending({ socket, release: "0.1.0", clock: systemClock });
  await vi.waitUntil(attends, { timeout: 9000 });
  expect(await run("factory config check").ended()).toMatchObject({
    code: 0,
    out: "O `config.yaml` é igual à Configuração vigente.\n",
    err: "",
  });
  const stopped = await run("factory stop").ended();
  expect(stopped).toMatchObject({ code: 0, err: expect.stringMatching(identity) as string });
  expect(stopped.out).toMatch(/^A parada começou\. /);
  expect(await controller.ended()).toMatchObject({ code: 0, out: "" });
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
  const { socket, run } = await installedFor(t);
  const controller = run("factory run");
  const attends = () => isAttending({ socket, release: "0.1.0", clock: systemClock });
  await vi.waitUntil(attends, { timeout: 9000 });
  controller.send("SIGSTOP");

  // The same clock, a hundred times faster.
  const before = `
    import timers from "node:timers/promises";
    import { syncBuiltinESMExports } from "node:module";
    const wait = timers.setTimeout;
    timers.setTimeout = (ms, ...others) => wait(ms / 100, ...others);
    syncBuiltinESMExports();
  `;
  expect(await run("factory stop", { before }).ended()).toMatchObject({
    code: 3,
    out: "",
    err: `O Controlador está com a Instalação (processo ${controller.pid}), mas não respondeu em 5 s. Nada foi enviado. Ele pode estar partindo: repita. Se continuar assim, leia o registro dele.\n`,
  });
});
