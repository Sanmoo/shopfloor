import { readdirSync, readFileSync, statSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sampleDefinition, sampleFiles } from "@factory/definition/api-test/definition-content";
import { assert, expect, test, type TestContext, vi } from "vitest";
import { requestOf } from "../request.ts";
import { executionFor } from "./execution.ts";

test("a start and an environment wake the loop, which was asleep", async (t) => {
  const { module, runs, definitionContent, recorded } = await executionFor(t);
  definitionContent.keep(sampleDefinition());
  const { workRuns, runControl } = module();
  module().start();
  // The clock does not move: nothing but the wake makes the loop look again.
  await new Promise((resolve) => setImmediate(resolve));
  await workRuns.implement(requestOf("r1", "u1"));
  await recorded(() => expect(runs.find("r1")!.need).not.toBeNull());
  const need = runs.find("r1")!.need!;
  await recorded(() => expect(runs.find("r1")!.occurrences[0]!.delay).not.toBeNull());
  await runControl.provideEnvironment({ run: "r1", need, allocation: "a1" });
  await recorded(() => expect(runs.find("r1")!.occurrences[0]!.inputs).not.toBeNull());
});

const ticketOf = (run: string) => ({ path: "request/ticket.json", text: `{"of":"${run}"}` });

/** `begin`: the run starts with an allocation. `ready`: its agent works, with everything that it needs in the sandbox. */
async function preparing(t: TestContext) {
  const execution = await executionFor(t);
  const { definitionContent, module, runs, clock, directory } = execution;
  definitionContent.keep(sampleDefinition());
  definitionContent.apply(sampleDefinition().version);
  module().start();
  /** Where the process of its agent finds what is of this machine. */
  const folderOf = (run: string) => {
    const [invocation] = runs.find(run)!.invocations;
    return join(directory, "agents", invocation!.id);
  };
  const occurrenceOf = (run: string) => runs.find(run)!.occurrences[0]!;
  return {
    ...execution,
    begin: async (run: string, unit: string) => {
      const request = { ...requestOf(run, unit), allocation: `of-${run}`, files: [ticketOf(run)] };
      expect(await module().workRuns.implement(request)).toEqual({ kind: "accepted" });
    },
    occurrenceOf,
    ready: async (run: string) =>
      await vi.waitFor(
        async () => {
          await clock.advance(5000);
          const [invocation] = runs.find(run)!.invocations;
          expect(invocation?.turns).toHaveLength(1);
          return occurrenceOf(run).inputs!;
        },
        { timeout: 8000, interval: 5 },
      ),
    folderOf,
    /** Each file of what was put together for the agent of the run, with its text. */
    materialsOf: (run: string) => {
      const root = folderOf(run);
      const files = readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map(({ parentPath, name }) => join(parentPath, name))
        .filter((file) => !file.startsWith(join(root, "sessions")));
      return Object.fromEntries(
        files.map((file) => [file.slice(root.length + 1), readFileSync(file, "utf8")]),
      );
    },
  };
}

const skill = (path: string) => sampleFiles[`skills/tdd/${path}`]!.content;
const materials = (run: string, commit: string, text: string) => ({
  "inputs/request/ticket.json": ticketOf(run).text,
  "inputs/request/checkouts.json": JSON.stringify([
    { repository: "acme/shop", path: "/workspace/checkout", commit },
  ]),
  "inputs/request/change.json": JSON.stringify({
    startCommit: commit,
    base: "main",
    currentCommit: null,
    hasPullRequest: false,
  }),
  "skills/builder/tdd/SKILL.md": skill("SKILL.md"),
  "skills/builder/tdd/scripts/run.sh": skill("scripts/run.sh"),
  "copies/0/a.ts": text,
});

test("the agent finds its inputs and its skills in the sandbox, and the copy of the code is in this machine", async (t) => {
  const { begin, ready, runs, sandboxOperation, materialsOf, folderOf } = await preparing(t);
  await begin("r1", "u1");
  const { path, skills } = await ready("r1");
  const expected = materials("r1", "c1", "one");
  expect(materialsOf("r1")).toEqual(expected);
  // Claude Code looks for it.
  expect(statSync(join(folderOf("r1"), "copies/0/.git")).isDirectory()).toBe(true);

  const { resource } = runs.find("r1")!.sandbox!;
  const read = async (file: string) => {
    const answer = await sandboxOperation.readFile({
      resource: resource!,
      path: file,
      maxBytes: 10_000,
    });
    assert(answer.kind === "read", file);
    return new TextDecoder().decode(answer.content);
  };
  for (const name of ["ticket", "checkouts", "change"] as const)
    expect(await read(`${path}/request/${name}.json`)).toBe(
      expected[`inputs/request/${name}.json`],
    );
  expect(skills).toEqual([{ agent: "builder", path: "/workspace/inputs/skills-builder" }]);
  expect(await read(`${skills[0]!.path}/tdd/SKILL.md`)).toBe(skill("SKILL.md"));
});

test("two runs in the same position, with the copy of one held in the middle: nothing is mixed", async (t) => {
  const { begin, ready, materialsOf, change, occurrenceOf, runs, recorded } = await preparing(t);
  const held = Promise.withResolvers<void>();
  const copy = change.copyCode.bind(change);
  change.copyCode = async (request) => {
    if (request.unit === "u1") await held.promise;
    return await copy(request);
  };
  await begin("r1", "u1");
  await recorded(() => expect(occurrenceOf("r1").code).not.toBeNull());
  change.commits.set("c2", { "a.ts": "two" });
  change.declarations.set("c2", { Dockerfile: "FROM debian:13" });
  change.target = "c2";
  await begin("r2", "u2");
  await ready("r2");
  held.resolve();
  // Without the clock: a minute later, the folder of the other one is put together again.
  await recorded(() => expect(runs.find("r1")!.invocations[0]?.turns).toHaveLength(1));
  expect(materialsOf("r1")).toEqual(materials("r1", "c1", "one"));
  expect(materialsOf("r2")).toEqual(materials("r2", "c2", "two"));
});

test("a copy that stopped in the middle leaves nothing in the next one", async (t) => {
  const { begin, ready, materialsOf, change, occurrenceOf, recorded } = await preparing(t);
  const copy = change.copyCode.bind(change);
  change.copyCode = async ({ into }) => {
    await writeFile(join(into, "half.ts"), "");
    change.copyCode = copy;
    return { kind: "inconclusive" };
  };
  await begin("r1", "u1");
  await recorded(() =>
    expect(occurrenceOf("r1").delay?.reason.code).toBe("preparation-inconclusive"),
  );
  await ready("r1");
  expect(materialsOf("r1")).toEqual(materials("r1", "c1", "one"));
  expect(occurrenceOf("r1")).toMatchObject({ attempt: 1, delay: null });
});

test("the bound copy is damaged while the code is prepared: the run stops, and the other one goes on", async (t) => {
  const { begin, ready, runs, change, definitionContent, recorded } = await preparing(t);
  const { version } = sampleDefinition();
  const prepare = change.prepare.bind(change);
  change.prepare = async (request) => {
    definitionContent.damage(version);
    return await prepare(request);
  };
  await begin("r1", "u1");
  await recorded(() => expect(runs.find("r1")!.stops).toHaveLength(1));
  expect(runs.find("r1")).toMatchObject({
    allocation: "of-r1",
    sandbox: { resource: expect.any(String) as string },
    occurrences: [{ attempt: 1, isAttemptOpen: true, code: { attempt: 1 }, inputs: null }],
    stops: [{ position: null, causes: [{ code: "process-unreadable" }] }],
  });
  definitionContent.repair(version);
  change.prepare = prepare;
  await begin("r2", "u2");
  await ready("r2");
});
