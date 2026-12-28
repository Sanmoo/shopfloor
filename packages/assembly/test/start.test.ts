import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import { openInstallation } from "@factory/administration/module";
import { controlledClock } from "@factory/shared/controlled-clock";
import { createDatabase } from "@factory/shared/sqlite";
import { describe, expect, test, vi, type TestContext } from "vitest";
import { modules } from "../src/modules.ts";
import { contentOf, example, installationFor } from "./installation.ts";

type Installation = Awaited<ReturnType<typeof installationFor>>;

/** What came of a start: what it said between the first line and the last, its log, and whether it changed something but `run/`. */
async function startOver(
  { root, lines, logged, start }: Installation,
  change?: Parameters<Installation["start"]>[0],
) {
  const content = async () => {
    const files = Object.entries(await contentOf(root));
    const folders = (await readdir(root)).filter((name) => name !== "run");
    return JSON.stringify([folders, files.filter(([path]) => !path.startsWith("run/"))]);
  };
  const before = await content();
  lines.length = 0;
  const code = await start(change).code;
  const hasChanged = (await content()) !== before;
  return { code, said: lines.slice(1, -1), logged: logged(), hasChanged };
}

/** Each reason in a line, all of them in the log, and nothing changed. */
const refusedWith = (reasons: readonly string[]) => ({
  code: 2,
  said: reasons,
  logged: [
    { code: "controller-starting", module: "assembly" },
    { code: "start-refused", module: "assembly", reasons },
  ],
  hasChanged: false,
});

const guide = "Siga «Registro estragado», no guia de instalação.";
const state = {
  format: 1,
  release: "0.1.0",
  createdAt: "2026-12-24T10:00:00.000Z",
  closedAt: null,
};

test.for([
  {
    name: "closed",
    content: { ...state, closedAt: "2026-12-26T18:00:00.000Z" },
    reason:
      "Os registros estão encerrados desde 2026-12-26 18:00 UTC. Para voltar a trabalhar com eles: `factory records reopen`.",
  },
  {
    name: "of another Release, still open",
    content: { ...state, release: "0.0.9" },
    reason:
      "Os registros são da Release 0.0.9 e não estão encerrados. Encerre-os com ela: `releases/0.0.9/factory.mjs records close`.",
  },
  {
    name: "whose state cannot be read",
    content: {},
    reason: `\`records/state.json\` não pode ser lido: o conteúdo dele não tem a forma esperada. A Factory não toca nos registros. ${guide}`,
  },
])("records $name are refused, before any database opens", async ({ content, reason }, t) => {
  const installation = await installationFor(t);
  const { root } = installation;
  await mkdir(join(root, "records", "administration"), { recursive: true });
  await writeFile(join(root, "records", "administration", "records.db"), "not a database");
  await writeFile(join(root, "records", "state.json"), JSON.stringify(content));

  expect(await startOver(installation)).toEqual(refusedWith([reason]));
});

test.for([
  {
    name: "missing",
    content: null,
    reasons: ["O `config.yaml` não pode ser lido: o arquivo não existe."],
  },
  {
    name: "with every problem",
    content: example.replace("acme/", "").replace("123456", "none"),
    reasons: [
      "`config.yaml`, `definition.repository`: O valor de `definition.repository` não serve. Use `dono/nome`, de um repositório do GitHub, ou o caminho absoluto de um repositório Git local.",
      "`config.yaml`, `githubApp.id`: O valor de `githubApp.id` não serve. Use o número do GitHub App, sem aspas.",
    ],
  },
  {
    name: "that is not YAML",
    content: "version: 1\ndefinition: [",
    reasons: [
      "`config.yaml`, linha 2: O arquivo não é um YAML que a Factory aceita: a sintaxe está errada. Corrija a linha indicada ou, se ela estiver certa, as aspas abertas antes dela.",
    ],
  },
])("without records, a `config.yaml` $name is refused", async ({ content, reasons }, t) => {
  const installation = await installationFor(t);
  const file = join(installation.root, "config.yaml");
  await rm(file);
  if (content !== null) await writeFile(file, content);

  expect(await startOver(installation)).toEqual(refusedWith(reasons));
});

test("the file that `prepare` creates, still with its empty fields, creates no records", async (t) => {
  const { root, start, logged } = await installationFor(t);
  await rm(join(root, "config.yaml"));
  await openInstallation({
    root,
    release: "0.1.0",
    clock: controlledClock(state.createdAt),
  }).preparation.prepare();

  expect(await start().code).toBe(2);
  expect(logged().at(-1)?.["reasons"]).toHaveLength(6);
  expect(await readdir(root)).toEqual(["config.yaml", "credentials", "run"]);
});

test("a second Controller is refused at once", async (t) => {
  const installation = await installationFor(t);
  const first = installation.start();
  await first.started();

  const reason = `Já há um Controlador nesta Instalação (processo ${process.pid}).`;
  expect(await startOver(installation)).toEqual(refusedWith([reason]));
  await first.stop();
  expect(await first.code).toBe(0);
});

const database = "records/administration/records.db";

test.for<{ name: string; damage: (file: string) => Promise<void>; reason: string }>([
  { name: "missing", damage: (file) => rm(file), reason: "o arquivo não existe" },
  { name: "empty", damage: (file) => writeFile(file, ""), reason: "ele está vazio" },
  {
    name: "of another version",
    async damage(file) {
      await rm(file);
      createDatabase(file, ["CREATE TABLE a (b TEXT) STRICT", "CREATE TABLE c (d TEXT) STRICT"]);
    },
    reason: "ele é da versão 2, e não da 1",
  },
  {
    name: "that is not a database",
    damage: (file) => writeFile(file, "text"),
    reason: "ele está estragado",
  },
  {
    name: "damaged after its first page",
    async damage(file) {
      const content = await readFile(file);
      await writeFile(file, content.fill(0xff, 4096));
    },
    reason: "ele está estragado",
  },
])("a database $name is refused", async ({ damage, reason }, t) => {
  const installation = await installationFor(t);
  await installation.live();
  await damage(join(installation.root, database));

  const said = `O banco \`${database}\` não abre: ${reason}. ${guide}`;
  expect(await startOver(installation)).toEqual(refusedWith([said]));
});

test("a folder that cannot be read is of the storage, and not a damaged database", async (t) => {
  const { root, live, start, logged } = await installationFor(t);
  await live();
  const folder = join(root, "records", "administration");
  await chmod(folder, 0o000);
  t.onTestFinished(() => chmod(folder, 0o700));

  expect(await start().code).toBe(1);
  expect(logged().at(-1)).toEqual({
    code: "storage-failed",
    module: "assembly",
    file: database,
    reason: "Error: unable to open database file",
  });
});

const command = { id: "1-1", author: "ops" };

test("the start applies nothing: the revision stays, and the change in the file is shown", async (t) => {
  const { root, live } = await installationFor(t);
  await live({}, (administration) => administration.configurationApplication.apply({ command }));
  await writeFile(join(root, "config.yaml"), example.replace("main", "release"));

  let shown: unknown;
  await live({}, async ({ configurationView }) => {
    shown = await configurationView.view();
  });
  expect(shown).toMatchObject({
    revision: { number: 1 },
    declared: {
      state: "not-applied",
      changes: [{ path: "definition.branch", before: "main", after: "release" }],
    },
  });
});

test("Administration works over the files of this Installation", async (t) => {
  const { root, clock, live } = await installationFor(t);
  await live({}, (administration) => administration.configurationApplication.apply({ command }));
  const windows = [
    { credential: "github:123456", bucket: null, until: "2026-12-24T11:00:00.000Z" },
  ];
  const limits = { format: 1, windows: [{ ...windows[0], signals: 1 }] };
  await writeFile(join(root, "records", "provider-limits.json"), JSON.stringify(limits));

  const seen: unknown[] = [];
  await live({}, async (administration) => {
    seen.push(
      await administration.installationView.view(),
      await administration.account(),
      await administration.providerUsage.view(),
    );
  });
  expect(seen).toEqual([
    {
      kind: "read",
      release: "0.1.0",
      controller: { state: "running", since: "2026-12-24T10:00:00.000Z" },
      closedAt: null,
    },
    {
      kind: "known",
      appId: 123456,
      privateKeyPath: join(root, "credentials", "github-app.pem"),
    },
    { kind: "counted", credentials: [], windows },
  ]);

  const logs: string[] = [];
  const logOf = (module: string) => {
    logs.push(module);
    return () => {};
  };
  const context = { root, release: "0.1.0", mode: "cli", clock, logOf, exit: () => {} } as const;
  const { administration } = await modules.create(context, (_name, create) => create());
  expect(await administration.providerUsage.view()).toEqual({ kind: "windows-only", windows });
  administration.close();
  expect(logs).toContain("administration");
});

/** The only programs of the machine are these scripts. */
async function onlyPrograms(t: TestContext, programs: Record<string, string>) {
  const folder = await mkdtemp(join(os.tmpdir(), "assembly-"));
  t.onTestFinished(() => rm(folder, { recursive: true }));
  for (const [name, script] of Object.entries(programs)) {
    await writeFile(join(folder, name), `#!/bin/sh\n${script}\n`, { mode: 0o700 });
  }
  vi.stubEnv("PATH", folder);
  t.onTestFinished(() => void vi.unstubAllEnvs());
}

describe("a machine that does not serve", () => {
  test("lacks everything, and has a long path: all of it is said at once", async (t) => {
    const installation = await installationFor(t);
    await installation.live();
    await onlyPrograms(t, {});
    vi.spyOn(os, "machine").mockReturnValueOnce("aarch64");

    const socket = () => ({ kind: "root-too-long", socketBytes: 108 }) as const;
    expect(await startOver(installation, { installation: { socket } })).toEqual(
      refusedWith([
        "A Factory só roda em Linux x86_64. Esta máquina é Linux aarch64.",
        "O `git` não foi encontrado. Instale a versão 2.47 ou posterior.",
        "O programa `flock` não foi encontrado. Instale o pacote `util-linux`.",
        "O caminho da Instalação é longo demais: o do socket teria 108 bytes, e o limite é 107. Mova a Instalação.",
      ]),
    );
  });

  test("a `git` of another major version serves", async (t) => {
    const { live } = await installationFor(t);
    await onlyPrograms(t, { git: "echo git version 3.0.0", flock: "" });
    expect(await live()).toBe(0);
  });

  test.for(["2.46.9", "1.99.0"])("has the `git` %s", async (version, t) => {
    const installation = await installationFor(t);
    await onlyPrograms(t, { git: `echo git version ${version}`, flock: "" });

    expect(await startOver(installation)).toEqual(
      refusedWith([`O \`git\` ${version} é antigo. Instale a versão 2.47 ou posterior.`]),
    );
  });
});
