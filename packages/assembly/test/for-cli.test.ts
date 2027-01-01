import { spawnSync } from "node:child_process";
import { chmod, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openInstallation } from "@factory/administration/module";
import type { Need, Opened } from "@factory/cli/module";
import { assert, describe, expect, test, vi, type TestContext } from "vitest";
import type { Exposed } from "../src/exposed.ts";
import { modules } from "../src/modules.ts";
import { createRecords } from "../src/records.ts";
import { contentOf, example, installationFor, onlyPrograms, withAnother } from "./installation.ts";

/** By subject and by function, with the names in the code. */
type AnyContracts = Record<string, Record<string, Exposed>>;
type Installation = Awaited<ReturnType<typeof installationFor>>;

const createdAt = "2026-12-24T10:00:00.000Z";
const closedAt = "2026-12-26T18:00:00.000Z";
const exposed = [
  "installation-view.view",
  "configuration-application.apply",
  "configuration-hold.whileUnchanged",
  "test-acts.give",
];
const ofTheTest = withAnother(
  () => ({ testActs: { give: async () => ({ kind: "given" }) } }),
  exposed,
).modules;
const command = { id: "1-1", author: "ops" };

/** `work` with what was opened, and the end of the line. */
async function through<T>(
  opened: Opened,
  work: (contracts: AnyContracts) => Promise<T>,
): Promise<T> {
  assert(opened.kind === "open", JSON.stringify(opened));
  try {
    return await work(opened.contracts as unknown as AnyContracts);
  } finally {
    await opened.close();
  }
}

/** The records of the Release 0.1.0, with the databases of all the modules, and with this in `state.json`. */
async function recordsOf(
  { root, clock }: Installation,
  state: object = {},
  { records }: Pick<typeof modules, "records"> = ofTheTest,
) {
  await createRecords(root, records, openInstallation({ root, release: "0.1.0", clock }));
  const own = { format: 1, release: "0.1.0", createdAt, closedAt: null };
  await writeFile(join(root, "records", "state.json"), JSON.stringify({ ...own, ...state }));
}

const allButRead: readonly Need[] = [
  "act",
  "records",
  "check-configuration",
  "apply-configuration",
];

/** `err`: the first line. `out`: a part of it. Of a view, only what comes from this Installation: its phrases are of Queries, and
 *  only the tests of that part run when they change. */
type Said = { readonly code: number; readonly out?: string; readonly err?: string };
const lines = [
  "factory status",
  "factory quota",
  "factory config check",
  "factory config apply",
  "factory stop",
  "factory records close",
  "factory records reopen",
] as const;
const every = (said: Said) =>
  Object.fromEntries(lines.map((line) => [line, said])) as Record<(typeof lines)[number], Said>;
const refusedBecause = (err: string) => every({ code: 2, err });
const allShown = {
  "factory status": { code: 0, out: " 0.1.0\n" },
  "factory quota": { code: 0 },
};
const noRecords =
  "Esta Instalação ainda não tem registros. Rode `factory config apply` para criá-los.";
const unreadable =
  "`records/state.json` não pode ser lido: o conteúdo dele não tem a forma esperada. A Factory não toca nos registros. Siga «Registro estragado», no guia de instalação.";
const canStart = "O `config.yaml` serve a esta Release. Para partir: `factory run`.";
const canCreate =
  "O `config.yaml` pode ser aplicado. Para criar os registros: `factory config apply`.";
const applied = { code: 0, out: "Aplicado. A Configuração vigente é a revisão 1." };
const closed = "Os registros estão encerrados. O Controlador não parte mais com eles.";
const reopened = "Os registros foram reabertos. Para continuar: `factory run`.";

const accepted: {
  name: string;
  /** null: there are no records. */
  state: object | null;
  release: string;
  /** The code of a Controller that parts and receives the signal to stop. */
  start: 0 | 2;
  says: Record<(typeof lines)[number], Said>;
}[] = [
  {
    name: "no records",
    state: null,
    release: "0.1.0",
    start: 0,
    says: {
      ...refusedBecause(noRecords),
      "factory status": { code: 0, out: noRecords },
      "factory config check": { code: 0, out: canCreate },
      "factory config apply": applied,
    },
  },
  {
    name: "own records",
    state: {},
    release: "0.1.0",
    start: 0,
    says: {
      ...allShown,
      "factory config check": { code: 0, out: "O `config.yaml` pode ser aplicado." },
      "factory config apply": applied,
      "factory stop": { code: 0, out: "O Controlador já está parado." },
      "factory records close": { code: 0, out: closed },
      "factory records reopen": { code: 0, out: reopened },
    },
  },
  {
    name: "own records, closed",
    state: { closedAt },
    release: "0.1.0",
    start: 2,
    says: {
      ...refusedBecause(
        "Os registros estão encerrados desde 2026-12-26 18:00 UTC: só dá para consultar e exportar. Para voltar a trabalhar com eles: `factory records reopen`.",
      ),
      ...allShown,
      "factory records close": { code: 0, out: closed },
      "factory records reopen": { code: 0, out: reopened },
    },
  },
  {
    name: "records of another Release, closed",
    state: { closedAt },
    release: "0.2.0",
    start: 0,
    says: {
      ...refusedBecause(
        `Os registros são da Release 0.1.0 e estão encerrados. O próximo \`factory run\` os guarda em \`archive/0.1.0-${createdAt}/\` e começa outros. Para consultá-los: \`<root>/releases/0.1.0/factory.mjs status\`.`,
      ),
      "factory config check": { code: 0, out: canStart },
    },
  },
  {
    name: "records of another Release, open",
    state: {},
    release: "0.2.0",
    start: 2,
    says: refusedBecause(
      "Os registros são da Release 0.1.0 e não estão encerrados. Encerre-os com ela: `<root>/releases/0.1.0/factory.mjs records close`.",
    ),
  },
  {
    name: "records whose state cannot be read",
    state: { format: 2 },
    release: "0.1.0",
    start: 2,
    says: {
      ...refusedBecause(unreadable),
      "factory stop": { code: 2, err: `O Controlador já está parado. ${unreadable}` },
    },
  },
];

describe.for(accepted)("$name", ({ state, release, start, says }) => {
  /** `isRefused`: no database may be touched, and what is in the place of each one would not open. */
  const prepared = async (t: TestContext, isRefused: boolean) => {
    const installation = await installationFor(t);
    if (state) await recordsOf(installation, state, modules);
    for (const name of state && isRefused ? Object.keys(modules.records) : []) {
      await writeFile(join(installation.root, "records", name, "records.db"), "not a database");
    }
    const content = async () => {
      const { "run/controller.lock": _, ...files } = await contentOf(installation.root);
      return files;
    };
    const before: unknown = isRefused ? await content() : expect.anything();
    /** Whatever the answer was, the next one finds the Installation free. */
    const expectFreeLock = async () => {
      const lock = await openInstallation({ ...installation, release }).lock("cli");
      assert(lock.kind === "held");
      lock.release();
    };
    return { installation, content, before, expectFreeLock };
  };

  test(`a Controller ends with ${start}`, async (t) => {
    const { installation, content, before } = await prepared(t, start === 2);
    expect(await installation.live({ release })).toBe(start);
    expect(await content()).toEqual(before);
  });

  test.for(lines)("`%s`", async (line, t) => {
    const { code, out = "", err = "" } = says[line];
    const { installation, content, before, expectFreeLock } = await prepared(t, err !== "");
    const said = await installation.line(line, release);
    const [reason] = said.err
      .replace(/^Identidade do comando: .*\n/, "")
      .replace(installation.root, "<root>")
      .split("\n");

    expect({ ...said, err: reason }).toEqual({
      kind: "done",
      code,
      out: expect.stringContaining(out),
      err,
    });
    expect(await content()).toEqual(before);
    await expectFreeLock();
  });
});

describe("the first `apply`", () => {
  test("creates the records, and the Configuration is there when the Controller starts", async (t) => {
    const { open: openFor, live } = await installationFor(t);
    const opened = await openFor("apply-configuration", { modules: ofTheTest });
    const answer = await through(opened, (contracts) =>
      contracts["configurationApplication"]!["apply"]!({ command }),
    );
    expect(answer).toMatchObject({ kind: "applied", revision: 1 });

    let view: unknown;
    await live({}, async ({ configurationView }) => (view = await configurationView.view()));
    expect(view).toMatchObject({ revision: { number: 1 } });
  });

  test.for([
    {
      name: "refused",
      content: example.replace("acme/", ""),
      answer: { kind: "refused", problems: [{ path: "definition.repository" }] },
    },
    { name: "missing", content: null, answer: { kind: "missing" } },
  ])("with a `config.yaml` $name, it creates nothing", async ({ content, answer }, t) => {
    const { root, open: openFor } = await installationFor(t);
    await rm(join(root, "config.yaml"));
    if (content !== null) await writeFile(join(root, "config.yaml"), content);

    const opened = await openFor("apply-configuration");
    expect(opened).toMatchObject({ kind: "declared", archives: false, answer });
    expect(await readdir(root)).not.toContain("records");
    // Who asks for something else learns which is the first step.
    const hasConfiguration = content !== null;
    expect(await openFor("read")).toEqual({ kind: "no-records", hasConfiguration });
  });

  test("in a machine where no Controller would start, it creates nothing", async (t) => {
    const { root, open: openFor } = await installationFor(t);
    await onlyPrograms(t, { git: "echo git version 2.40.1", flock: "exit 0" });

    const machineChecks = async () => ["Falta um programa."];
    const change = { modules: { ...modules, machineChecks } };
    expect(await openFor("apply-configuration", change)).toEqual({
      kind: "machine-refused",
      reasons: [
        "O `git` 2.40.1 é antigo. Instale a versão 2.47 ou posterior.",
        "Falta um programa.",
      ],
    });
    expect(await readdir(root)).not.toContain("records");
  });
});

describe("a failure of the storage, which may pass", () => {
  test("the folder of the Installation does not let the CLI in", async (t) => {
    const { root, open: openFor } = await installationFor(t);
    await chmod(root, 0o500);
    t.onTestFinished(() => chmod(root, 0o700));
    expect(await openFor("read")).toEqual({
      kind: "storage-failed",
      reason: `EACCES: permission denied, mkdir '${join(root, "run")}'`,
      hasCreated: false,
    });
  });

  test("a database that is whole does not open, and nobody has to repair it", async (t) => {
    const installation = await installationFor(t);
    await recordsOf(installation);
    const folder = join(installation.root, "records/another");
    await chmod(folder, 0o000);
    t.onTestFinished(() => chmod(folder, 0o700));
    expect(await installation.open("act", { modules: ofTheTest })).toEqual({
      kind: "storage-failed",
      reason: "records/another/records.db: Error: unable to open database file",
      hasCreated: false,
    });
  });

  const full = Object.assign(new Error("database or disk is full"), {
    code: "ERR_SQLITE_ERROR",
    errcode: 13,
  });
  const fail = () => {
    throw full;
  };
  test.for([
    {
      name: "while the records are created",
      hasCreated: false,
      failing: {
        ...ofTheTest,
        records: {
          ...ofTheTest.records,
          another: { ...ofTheTest.records.another, createRecords: fail },
        },
      },
    },
    { name: "after that", hasCreated: true, failing: withAnother(fail, exposed).modules },
  ])("the disk is full $name", async ({ hasCreated, failing }, t) => {
    const { root, open: openFor } = await installationFor(t);
    const opened = await openFor("apply-configuration", { modules: failing });
    expect(opened).toMatchObject({ kind: "storage-failed", hasCreated });
    expect((await readdir(root)).includes("records")).toBe(hasCreated);
  });
});

test("without `flock` there is no lock, and nothing is opened", async (t) => {
  const { root, open: openFor } = await installationFor(t);
  await onlyPrograms(t, {});

  expect(await openFor("read")).toEqual({
    kind: "machine-refused",
    reasons: ["O programa `flock` não foi encontrado. Instale o pacote `util-linux`."],
  });
  expect(await readdir(root)).toEqual(["config.yaml"]);
});

describe("one process at a time", () => {
  test("with a Controller, it is the one that answers", async (t) => {
    const { root, start, open: openFor } = await installationFor(t);
    const controller = start({ modules: ofTheTest });
    await controller.started();

    const opened = await openFor("act", { modules: ofTheTest });
    const view = await through(opened, (contracts) => contracts["installationView"]!["view"]!());
    expect(view).toMatchObject({ controller: { state: "running" } });
    // The Controller of another Release attends too, and who calls learns which one it is.
    const other = await openFor("act", { release: "0.2.0", modules: ofTheTest });
    await through(other, async (contracts) => {
      const given = contracts["testActs"]!["give"]!();
      await expect(given).rejects.toMatchObject({ reason: "other-release", release: "0.1.0" });
    });
    await controller.stop();
    expect(await controller.code).toBe(0);
    expect(await readdir(join(root, "run"))).toEqual(["controller.lock"]);
  });

  test.for([
    { holder: "controller", kind: "controller-silent" },
    { holder: "cli", kind: "busy" },
  ] as const)("a $holder that has the lock and does not answer: $kind", async (one, t) => {
    const { root, clock, open: openFor } = await installationFor(t);
    const held = await openInstallation({ root, release: "0.1.0", clock }).lock(one.holder);
    assert(held.kind === "held");
    t.onTestFinished(() => held.release());

    let isOver = false;
    const opened = openFor("act", { modules: ofTheTest }).finally(() => (isOver = true));
    const andNow = async () => {
      await clock.advance(500);
      return isOver;
    };
    await vi.waitUntil(andNow, { interval: 1, timeout: 5000 });
    expect(await opened).toEqual({ kind: one.kind, pid: process.pid });
  });

  test("the lock is given back only after the databases close", async (t) => {
    const installation = await installationFor(t);
    const { root } = installation;
    await recordsOf(installation);
    const statuses: (number | null)[] = [];
    const ask = () => {
      const file = join(root, "run", "controller.lock");
      statuses.push(spawnSync("flock", ["--nonblock", file, "true"]).status);
    };
    const watching = withAnother(() => ({ close: ask }), exposed).modules;

    await through(await installation.open("read", { modules: watching }), async () => {});
    ask();
    expect(statuses).toEqual([1, 0]);
  });
});

const damaged = "ele está estragado";

describe.for([
  { module: "another", working: ["installationView", "view"], lost: ["testActs", "give"] },
  { module: "administration", working: ["testActs", "give"], lost: ["installationView", "view"] },
] as const)("the database of `$module` does not open", ({ module, working, lost }) => {
  const file = `records/${module}/records.db`;

  test.for([
    { name: "missing", content: null, reason: "o arquivo não existe" },
    { name: "damaged", content: "not a database", reason: damaged },
  ])("$name: every act is refused, and the rest can be read", async ({ content, reason }, t) => {
    const installation = await installationFor(t);
    const { root, open: openFor } = installation;
    await recordsOf(installation);
    await rm(join(root, file));
    if (content !== null) await writeFile(join(root, file), content);
    const before = await contentOf(join(root, "records"));

    for (const needs of allButRead) {
      const refused = { kind: "database", file, reason };
      expect(await openFor(needs, { modules: ofTheTest })).toEqual(refused);
    }
    await through(await openFor("read", { modules: ofTheTest }), async (contracts) => {
      expect(await contracts[working[0]]![working[1]]!()).toMatchObject({
        kind: expect.any(String) as string,
      });
      await expect(contracts[lost[0]]![lost[1]]!()).rejects.toThrow(`${file}: ${reason}`);
    });
    expect(await contentOf(join(root, "records"))).toEqual(before);
  });
});

test.for([
  { line: "factory stop", start: "O Controlador já está parado. " },
  { line: "factory records close", start: "" },
])("`$line` over a damaged database", async ({ line, start }, t) => {
  const installation = await installationFor(t);
  await recordsOf(installation, {}, modules);
  await writeFile(join(installation.root, "records/administration/records.db"), "not a database");
  expect(await installation.line(line)).toEqual({
    kind: "done",
    code: 2,
    out: "",
    err: `${start}O banco \`records/administration/records.db\` não abre: ${damaged}. Nada foi feito. Siga «Registro estragado», no guia de instalação. As leituras continuam, sem esta parte.\n`,
  });
});

test.for([
  // The slots and the Works also depend on it.
  { module: "administration", readings: 8 },
  { module: "engineering", readings: 1 },
  { module: "steering", readings: 5 },
])(
  "without the database of $module, the status tells the cause, and is not whole",
  async ({ module, readings }, t) => {
    const installation = await installationFor(t);
    await recordsOf(installation, {}, modules);
    const file = `records/${module}/records.db`;
    await writeFile(join(installation.root, file), "not a database");
    installation.lines.length = 0;
    expect(await installation.line("factory status")).toMatchObject({ code: 3, err: "" });
    const causes = installation.logged().map(({ code, module, error }) => {
      expect(error).toContain(`${file}: ${damaged}`);
      return `${String(module)} ${String(code)}`;
    });
    expect(causes).toEqual(Array.from({ length: readings }, () => "queries reading-failed"));
  },
);

test("who receives the contracts of a module that does not open is created, and only its calls throw", async (t) => {
  const installation = await installationFor(t);
  await recordsOf(installation);
  await writeFile(join(installation.root, "records/administration/records.db"), "not a database");
  const reading = {
    ...ofTheTest,
    async create(context, openModule) {
      const created = await modules.create(context, openModule);
      const { epoch } = created.administration;
      const another = await openModule("another", async () => ({
        ...created.administration,
        close: () => {},
        testActs: { give: () => epoch.current() },
      }));
      return { ...created, another };
    },
  } satisfies typeof ofTheTest;

  await through(await installation.open("read", { modules: reading }), async (contracts) => {
    await expect(contracts["testActs"]!["give"]!()).rejects.toThrow(damaged);
  });
});

test("a function that holds a mutex is not given, not even in the own process", async (t) => {
  const installation = await installationFor(t);
  await recordsOf(installation);
  await through(await installation.open("read", { modules: ofTheTest }), async (contracts) => {
    const held = contracts["configurationHold"]!["whileUnchanged"]!(async () => {});
    await expect(held).rejects.toThrow("configuration-hold.whileUnchanged");
  });
});

test("what a module writes in the log of the CLI goes to the error output", async (t) => {
  const installation = await installationFor(t);
  await recordsOf(installation);
  await writeFile(join(installation.root, "records/provider-limits.json"), "{");
  installation.lines.length = 0;
  await through(await installation.open("read"), async () => {});
  expect(installation.logged()).toMatchObject([{ code: "provider-limits-ignored" }]);
});
