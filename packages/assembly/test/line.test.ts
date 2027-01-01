import { readdir, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { usedFunctions } from "@factory/cli/module";
import { unitReferenceStandIn } from "@factory/queries/api-test/unit-reference";
import { viewsStandIn } from "@factory/queries/api-test/views";
import { beforeAll, expect, test } from "vitest";
import { callController } from "../src/client.ts";
import { example, installationFor } from "./installation.ts";
import { fasterBy, installedFor, keepCompiled } from "./installed.ts";

beforeAll(keepCompiled);

test("the server exposes what the CLI calls, and nothing else", async (t) => {
  const { clock, socket, live } = await installationFor(t);
  const answered: string[] = [];
  const code = await live({}, async (...created) => {
    const ofQueries = { views: viewsStandIn(), unitReference: unitReferenceStandIn() };
    const contracts = Object.assign(ofQueries, ...created) as object;
    const all = Object.entries(contracts).flatMap(([subject, contract]) => {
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
    "change-export.exportCommits",
    "configuration-application.apply",
    "configuration-application.check",
    "definition-application.apply",
    "definition-application.check",
    "epoch.current",
    "installation-control.closeRecords",
    "installation-control.reopenRecords",
    "installation-control.stop",
    "resource-acts.verifyAgain",
    "run-sessions.copy",
    "ticket-commands.give",
    "unit-reference.work",
    "views.configuration",
    "views.configurationHistory",
    "views.definition",
    "views.definitionHistory",
    "views.images",
    "views.problems",
    "views.quota",
    "views.status",
    "views.ticket",
    "views.tickets",
    "views.work",
    "views.workHistory",
    "views.works",
  ]);
  expect(usedFunctions.toSorted()).toEqual(answered.toSorted());
});

const identity = /^Identidade do comando: 1-[0-9a-f-]{36}\n$/;

test("without a Controller, each act runs in a process of its own", async (t) => {
  const { root, run, line } = await installedFor(t, { isNew: true });
  const setup = await run("factory setup").ended();
  expect(setup).toMatchObject({ code: 0, err: "" });
  expect(setup.out).toContain(`Criado em \`${root}\`: credentials.\nJá existia: config.yaml.\n`);
  // What it compiled stays there, and the next ones open sooner.
  expect(await readdir(join(root, "releases/0.1.0"))).toContain(".compile-cache");
  const applied = await run("factory config apply").ended();
  expect(applied).toMatchObject({ code: 0, err: expect.stringMatching(identity) as string });
  expect(applied.out).toMatch(/^Aplicado\. A Configuração vigente é a revisão 1\.\n/);

  // Who applied is the user of that process. A reading in one of its own is in the test of the long view.
  const history = (await line("factory config --history")) as { code: number; out: string };
  expect(history).toMatchObject({ code: 0, err: "" });
  expect(history.out).toContain(` ${userInfo().username}\n`);
});

/** The folder of the terminal went away, like the one of a worktree. */
const inErasedFolder = `
  import { mkdtempSync, rmdirSync } from "node:fs";
  import { tmpdir } from "node:os";
  const folder = mkdtempSync(tmpdir() + "/assembly-");
  process.chdir(folder);
  rmdirSync(folder);
`;

test("with a Controller, it answers each line, until the one that stops it", async (t) => {
  const { line, run } = await installedFor(t);
  const controller = run("factory run", { before: fasterBy(10) });
  await controller.hasSaid("controller-started");
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  // From another process to that one, a line is enough: the one that stops it.
  const status = (await line("factory status")) as { code: number; out: string };
  expect(status).toMatchObject({ code: 0, err: "" });
  expect(status.out).toContain(" 0.1.0\n");
  expect(status.out).toMatch(/\nVagas +0 de 1\n/);
  const stopped = await run("factory stop", { before: inErasedFolder }).ended();
  expect(stopped).toMatchObject({ code: 0, err: expect.stringMatching(identity) as string });
  expect(stopped.out).toMatch(/^A parada começou\. /);
  const { code, out, lines } = await controller.ended();
  expect({ code, out }).toEqual({ code: 0, out: "" });
  const logged = lines.map((entry) => JSON.parse(entry) as { code: string; module: string });
  expect(logged.map(({ module, code }) => `${module} ${code}`)).toEqual([
    "assembly controller-starting",
    "assembly controller-started",
  ]);
  const after = (await line("factory status")) as { code: number; out: string };
  expect(after.code).toBe(0);
  expect(after.out).toMatch(/\nControlador +parado desde /);
  expect(after.out).not.toContain("Recursos");
});

test("a long view goes out whole", async (t) => {
  const { root, run, line } = await installedFor(t);
  const providers = Array.from(
    { length: 700 },
    (_, index) => `  - { name: p${index}, type: lizard, capacity: 0, key: k, project: p }\n`,
  );
  await writeFile(join(root, "config.yaml"), example + providers.join(""));
  expect(await line("factory config apply")).toMatchObject({ code: 0 });

  const { code, out } = await run("factory config").ended();
  expect(code).toBe(0);
  // More than a pipe holds.
  expect(out.length).toBeGreaterThan(65_536);
  // The last field of the file.
  expect(out).toMatch(/\nversion +1\n/);
});

test.for([
  { line: "factory config check", code: 0 },
  { line: "factory stop", code: 2 },
])("nobody reads what `$line` says: its code is the same", async ({ line, code }, t) => {
  const { run } = await installedFor(t);
  const { stopReading, ended } = run(line);
  stopReading();
  expect(await ended()).toMatchObject({ code });
});

test("with a Controller that is stuck, a line sends nothing", async (t) => {
  const { run } = await installedFor(t);
  const controller = run("factory run");
  await controller.hasSaid("controller-started");
  controller.send("SIGSTOP");

  const lines = ["factory stop", "factory status"];
  const ended = lines.map((line) => run(line, { before: fasterBy(100) }).ended());
  for (const said of await Promise.all(ended))
    expect(said).toMatchObject({
      code: 3,
      out: "",
      err: `O Controlador está com a Instalação (processo ${controller.pid}), mas não respondeu em 5 s. Nada foi enviado. Ele pode estar partindo: repita. Se continuar assim, leia o registro dele.\n`,
    });
});
