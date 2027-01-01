import { join } from "node:path";
import type * as engineering from "@factory/engineering/module";
import type * as execution from "@factory/execution/module";
import type * as resources from "@factory/resources/module";
import { openDatabase } from "@factory/shared/sqlite";
import { expect, test, vi } from "vitest";
import { repositoryIn } from "./definition-repository.ts";
import { installationFor } from "./installation.ts";

// `npm ci` installs it beside the tests, and never in the archive of a Release.
const claudeCode = vi.hoisted(() => ({ isInstalled: true }));
/** What the assembly gave to each one. */
const given = vi.hoisted(
  () =>
    ({}) as { execution: execution.Deps; resources: resources.Deps; engineering: engineering.Deps },
);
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

vi.mock("@factory/engineering/module", async (importOriginal) => {
  const real = await importOriginal<typeof engineering>();
  const createEngineering = (deps: engineering.Deps) => {
    given.engineering = deps;
    return real.createEngineering(deps);
  };
  return { ...real, createEngineering };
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

test("a Definition that uses Claude Code: without it, nobody starts", async (t) => {
  const { root, line, live, logged } = await installationFor(t);
  const { commit } = await repositoryIn(root);
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  claudeCode.isInstalled = false;
  t.onTestFinished(() => void (claudeCode.isInstalled = true));
  expect(await live()).toBe(0);

  claudeCode.isInstalled = true;
  expect(await line(`factory definition apply ${commit}`)).toMatchObject({ code: 0 });
  expect(await live()).toBe(0);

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

test("what each module asks of one that is created after it gets there, each thing in its place", async (t) => {
  const { live } = await installationFor(t);
  const reached: string[] = [];
  type Functions = Record<string, () => Promise<unknown>>;
  await live({}, async (...[, , , , engineering, steering]) => {
    const { execution: ofExecution, resources: ofResources, engineering: ofEngineering } = given;
    const contracts = {
      changeAroundActivity: ofExecution.changeAroundActivity.engineering,
      changeTools: ofExecution.changeTools.engineering,
      publishActivity: ofExecution.publishActivity.engineering,
      runEndings: ofExecution.runEndings.engineering,
      resourceChanges: ofResources.resourceChanges.engineering,
    };
    const ofSteering = {
      slotChanges: ofResources.slotChanges,
      advanceAuthorization: ofExecution.advanceAuthorization.steering,
      ticketReading: ofExecution.ticketReading.steering,
      runEvents: ofExecution.runEvents.steering,
      runEndings: ofExecution.runEndings.steering,
      ...ofEngineering.steering,
    };
    const ask = async (owner: string, asked: object, answers: object) => {
      for (const name of Object.keys(asked)) {
        const asking = (asked as Record<string, Functions>)[name]!;
        const answering = (answers as Record<string, Functions>)[name]!;
        for (const operation of Object.keys(asking)) {
          const spy = vi.spyOn(answering, operation).mockResolvedValue(operation);
          if ((await asking[operation]!()) === operation)
            reached.push(`${owner}: ${name}.${operation}`);
          spy.mockRestore();
        }
      }
    };
    await ask("engineering", contracts, engineering);
    await ask("steering", ofSteering, steering);
  });
  expect(reached).toEqual([
    "engineering: changeAroundActivity.effectiveDeclaration",
    "engineering: changeAroundActivity.prepare",
    "engineering: changeAroundActivity.copyCode",
    "engineering: changeAroundActivity.inspect",
    "engineering: changeAroundActivity.preserve",
    "engineering: changeTools.requestPreservation",
    "engineering: publishActivity.request",
    "engineering: publishActivity.state",
    "engineering: runEndings.concluded",
    "engineering: runEndings.ended",
    "engineering: resourceChanges.changed",
    "steering: slotChanges.changed",
    "steering: advanceAuthorization.check",
    "steering: ticketReading.read",
    "steering: runEvents.stopOpened",
    "steering: runEvents.stopResolved",
    "steering: runEvents.environmentNeeded",
    "steering: runEvents.environmentReleased",
    "steering: runEndings.concluded",
    "steering: runEndings.ended",
    "steering: workAuthorization.forRunEffect",
    "steering: observedIntegration.integrated",
    "steering: observedIntegration.integratedElsewhere",
  ]);
});
