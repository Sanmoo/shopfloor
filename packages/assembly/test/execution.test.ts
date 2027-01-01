import { join } from "node:path";
import type * as execution from "@factory/execution/module";
import type * as resources from "@factory/resources/module";
import { openDatabase } from "@factory/shared/sqlite";
import { expect, test, vi } from "vitest";
import { repositoryIn } from "./definition-repository.ts";
import { installationFor } from "./installation.ts";

// `npm ci` installs it beside the tests, and never in the archive of a Release.
const claudeCode = vi.hoisted(() => ({ isInstalled: true }));
/** What the assembly gave to each one. */
const given = vi.hoisted(() => ({}) as { execution: execution.Deps; resources: resources.Deps });
vi.mock("@factory/execution/module", async (importOriginal) => {
  const real = await importOriginal<typeof execution>();
  const hasClaudeCode = () => claudeCode.isInstalled;
  const createExecution = (deps: execution.Deps) => {
    given.execution = deps;
    return real.createExecution(deps, { hasClaudeCode });
  };
  return { ...real, createExecution };
});
vi.mock("@factory/resources/module", async (importOriginal) => {
  const real = await importOriginal<typeof resources>();
  const createResources = (deps: resources.Deps) => {
    given.resources = deps;
    return real.createResources(deps);
  };
  return { ...real, createResources };
});

/** What a person reads, without what aligns the columns. */
const plain = (out: string) => out.replaceAll(/ {2,}/g, " ");

test("the stop waits for Execution, and tells what is missing", async (t) => {
  const { root, clock, line, live } = await installationFor(t);
  const said = async (typed: string) => {
    const { code, out } = (await line(typed)) as { code: number; out: string };
    return { code, out: plain(out) };
  };
  expect(await said("factory config apply")).toMatchObject({ code: 0 });
  const file = join(root, "records/execution/records.db");
  const write = (sql: string) => {
    const records = openDatabase(file, [""]);
    records.transaction((db) => db.run(sql));
    records.close();
  };
  // A run with an agent whose end nobody proved.
  write("INSERT INTO runs VALUES ('E1', '{', 'W1', 0, 0, 1)");
  expect(await said("factory records close")).toEqual({
    code: 3,
    out: expect.stringContaining("Execução do processo E1") as string,
  });

  const code = await live({}, async () => {
    expect(await said("factory stop")).toMatchObject({ code: 0 });
    for (const _round of [1, 2, 3]) await clock.advance(2000);
    // It was told of the stop: from here on, no agent begins.
    const records = openDatabase(file, [""]);
    expect(records.read.one("SELECT start, finish FROM restriction")).toEqual({
      start: 1,
      finish: 1,
    });
    records.close();
    const status = await said("factory status");
    expect(status.out).toMatch(/\nPARADA\n.+\nExecução sem conclusão .*Execução do processo E1/);
    expect(await said("factory problem")).toEqual({
      code: 3,
      out: expect.stringContaining("\na Execução do processo E1\n") as string,
    });
    write("DELETE FROM runs");
  });
  expect(code).toBe(0);
});

test("a Definition that uses Claude Code: without it nobody starts, and with it no run goes on without who conducts it", async (t) => {
  const { root, clock, line, live, logged } = await installationFor(t);
  const { commit, version } = await repositoryIn(root);
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  claudeCode.isInstalled = false;
  t.onTestFinished(() => void (claudeCode.isInstalled = true));
  expect(await live()).toBe(0);

  claudeCode.isInstalled = true;
  expect(await line(`factory definition apply ${commit}`)).toMatchObject({ code: 0 });
  const code = await live({}, async (_administration, _definition, _resources, { workRuns }) => {
    const accepted = await workRuns.implement({
      run: "E1",
      unit: "W1",
      definition: version,
      process: "standard",
      targets: [{ repository: "acme/shop", name: "shop" }],
      reserve: { minutes: 180, costMicroUsd: 20_000_000 },
      allowedDestinations: [],
      allocation: null,
      files: [],
    });
    expect(accepted).toEqual({ kind: "accepted" });
    await vi.waitFor(async () => {
      const { out } = (await line("factory problem")) as { out: string };
      expect(plain(out)).toMatch(/\nExecução .+ Error: this Release does not have Steering\n/);
    });
    expect(await line("factory status")).toMatchObject({
      out: expect.stringMatching(/\nVagas +0 de 1\n/) as string,
    });
    await clock.advance(1000);
  });
  expect(code).toBe(0);

  claudeCode.isInstalled = false;
  expect(await live()).toBe(2);
  expect(logged().at(-1)).toEqual({
    code: "start-refused",
    module: "assembly",
    reasons: [
      expect.stringMatching(
        /^O Claude Code não está instalado nesta Release, e a Definição aplicada usa ele\. Rode `npm ci --omit=dev` em `\/.+`\.$/,
      ),
    ],
  });
  // Refused, it did not fall.
  expect(await line("factory status")).toMatchObject({
    out: expect.stringMatching(/ parado desde /) as string,
  });
});

test("what Execution and Resources ask of Engineering gets to it, each thing in its place", async (t) => {
  const { live } = await installationFor(t);
  const reached: string[] = [];
  type Functions = Record<string, () => Promise<unknown>>;
  await live({}, async (...[, , , , engineering]) => {
    const { changeAroundActivity, changeTools, publishActivity, runEndings } = given.execution;
    const contracts = {
      changeAroundActivity: changeAroundActivity.engineering,
      changeTools: changeTools.engineering,
      publishActivity: publishActivity.engineering,
      runEndings: runEndings.engineering,
      resourceChanges: given.resources.resourceChanges.engineering,
    };
    for (const name of Object.keys(contracts) as (keyof typeof contracts)[]) {
      const asking = contracts[name] as unknown as Functions;
      const answering = engineering[name] as unknown as Functions;
      for (const operation of Object.keys(asking)) {
        vi.spyOn(answering, operation).mockResolvedValue(operation);
        if ((await asking[operation]!()) === operation) reached.push(`${name}.${operation}`);
      }
    }
  });
  expect(reached).toEqual([
    "changeAroundActivity.effectiveDeclaration",
    "changeAroundActivity.prepare",
    "changeAroundActivity.copyCode",
    "changeAroundActivity.inspect",
    "changeAroundActivity.preserve",
    "changeTools.requestPreservation",
    "publishActivity.request",
    "publishActivity.state",
    "runEndings.concluded",
    "runEndings.ended",
    "resourceChanges.changed",
  ]);
});
