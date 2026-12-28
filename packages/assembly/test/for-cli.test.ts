import { spawnSync } from "node:child_process";
import { readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openInstallation } from "@factory/administration/module";
import { assert, describe, expect, test, vi, type TestContext } from "vitest";
import type { Need, Opened } from "../src/for-cli.ts";
import { modules } from "../src/modules.ts";
import { createRecords } from "../src/records.ts";
import { contentOf, example, installationFor, onlyPrograms, withAnother } from "./installation.ts";

type Installation = Awaited<ReturnType<typeof installationFor>>;
type Contracts = Extract<Opened, { kind: "open" }>["contracts"];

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
async function through<T>(opened: Opened, work: (contracts: Contracts) => Promise<T>): Promise<T> {
  assert(opened.kind === "open", JSON.stringify(opened));
  try {
    return await work(opened.contracts);
  } finally {
    await opened.close();
  }
}

/** The records of the Release 0.1.0, with the databases of all the modules, and with this in `state.json`. */
async function recordsOf({ root, clock }: Installation, state: object = {}) {
  await createRecords(root, ofTheTest.records, openInstallation({ root, release: "0.1.0", clock }));
  const own = { format: 1, release: "0.1.0", createdAt, closedAt: null };
  await writeFile(join(root, "records", "state.json"), JSON.stringify({ ...own, ...state }));
}

const all: readonly Need[] = [
  "read",
  "act",
  "records",
  "check-configuration",
  "apply-configuration",
];
const every = (answer: unknown) => Object.fromEntries(all.map((needs) => [needs, answer]));
/** It opened, and this is what `installation-view` answers. */
const open: unknown = expect.objectContaining({
  kind: "read",
  controller: { state: "stopped", end: null, at: null },
});
const noRecords = { kind: "no-records", hasConfiguration: true };
const ownClosed = { kind: "own-closed", closedAt };
const otherClosed = { kind: "other-closed", release: "0.1.0", archiveAs: `0.1.0-${createdAt}` };
const otherOpen = { kind: "other-open", release: "0.1.0" };
const unreadable = {
  kind: "unreadable",
  file: "records/state.json",
  reason: "o conteúdo dele não tem a forma esperada",
};
const checked = (archives: boolean) => ({ kind: "declared", archives, answer: { kind: "valid" } });

const accepted: {
  name: string;
  /** null: there are no records. */
  state: object | null;
  release: string;
  /** The code of a Controller that parts and receives the signal to stop. */
  start: 0 | 2;
  answers: Record<string, unknown>;
}[] = [
  {
    name: "no records",
    state: null,
    release: "0.1.0",
    start: 0,
    answers: {
      ...every(noRecords),
      "check-configuration": checked(false),
      "apply-configuration": open,
    },
  },
  { name: "own records", state: {}, release: "0.1.0", start: 0, answers: every(open) },
  {
    name: "own records, closed",
    state: { closedAt },
    release: "0.1.0",
    start: 2,
    answers: { ...every(ownClosed), read: open, records: open },
  },
  {
    name: "records of another Release, closed",
    state: { closedAt },
    release: "0.2.0",
    start: 0,
    answers: { ...every(otherClosed), "check-configuration": checked(true) },
  },
  {
    name: "records of another Release, open",
    state: {},
    release: "0.2.0",
    start: 2,
    answers: every(otherOpen),
  },
  {
    name: "records whose state cannot be read",
    state: { format: 2 },
    release: "0.1.0",
    start: 2,
    answers: every(unreadable),
  },
];

describe.for(accepted)("$name", ({ state, release, start, answers }) => {
  /** `isRefused`: no database may be touched, and what is in the place of each one would not open. */
  const prepared = async (t: TestContext, isRefused: boolean) => {
    const installation = await installationFor(t);
    if (state) await recordsOf(installation, state);
    for (const name of state && isRefused ? Object.keys(ofTheTest.records) : []) {
      await writeFile(join(installation.root, "records", name, "records.db"), "not a database");
    }
    const content = async () => {
      const { "run/controller.lock": _, ...files } = await contentOf(installation.root);
      return files;
    };
    const before: unknown = isRefused ? await content() : expect.anything();
    return { installation, content, before };
  };

  test(`a Controller ends with ${start}`, async (t) => {
    const { installation, content, before } = await prepared(t, start === 2);
    expect(await installation.live({ release, modules: ofTheTest })).toBe(start);
    expect(await content()).toEqual(before);
  });

  test.for(all)("%s", async (needs, t) => {
    const { installation, content, before } = await prepared(t, answers[needs] !== open);
    const opened = await installation.open(needs, { release, modules: ofTheTest });
    const view = (contracts: Contracts) => contracts["installationView"]!["view"]!();
    const answer = opened.kind === "open" ? await through(opened, view) : opened;

    expect(answer).toEqual(answers[needs]);
    expect(await content()).toEqual(before);
    // Whatever the answer was, the next one finds the Installation free.
    const lock = await openInstallation({ ...installation, release }).lock("cli");
    assert(lock.kind === "held");
    lock.release();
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
    { name: "missing", content: null, answer: { kind: "unreadable" } },
  ])("with a `config.yaml` $name, it creates nothing", async ({ content, answer }, t) => {
    const { root, open: openFor } = await installationFor(t);
    await rm(join(root, "config.yaml"));
    if (content !== null) await writeFile(join(root, "config.yaml"), content);

    const opened = await openFor("apply-configuration");
    expect(opened).toMatchObject({ kind: "declared", archives: false, answer });
    expect(await readdir(root)).not.toContain("records");
    // Who asks for something else learns which is the first step.
    expect(await openFor("read")).toEqual({ ...noRecords, hasConfiguration: content !== null });
  });

  test("in a machine where no Controller would start, it creates nothing", async (t) => {
    const { root, open: openFor } = await installationFor(t);
    await onlyPrograms(t, { git: "echo git version 2.40.1", flock: "exit 0" });

    expect(await openFor("apply-configuration")).toEqual({
      kind: "machine-refused",
      reasons: ["O `git` 2.40.1 é antigo. Instale a versão 2.47 ou posterior."],
    });
    expect(await readdir(root)).not.toContain("records");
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

    for (const needs of all.filter((other) => other !== "read")) {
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
