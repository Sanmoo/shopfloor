import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { expect, test, type TestContext } from "vitest";
import { delegation, invocation, occurrence, working } from "../invocation.ts";
import { requestOf } from "../request.ts";
import { executionFor } from "./execution.ts";

const at = "2026-12-30T10:05:00.000Z";
const over = { goneAt: at, endedAt: at, commands: "stopped" } as const;
const session = (digest: string) => ({ session: digest, digest });
const [ofActivity, ofDelegation, ofNobody] = ["contents/a", "contents/b", "contents/c"];

/** `r1` goes on, with one invocation that ended and one that did not. `r2` is final. */
async function leftovers(t: TestContext) {
  const execution = await executionFor(t);
  const { runs, directory, module, definitionContent } = execution;
  definitionContent.keep(sampleDefinition());
  for (const [run, unit] of [
    ["r1", "u1"],
    ["r2", "u2"],
  ] as const)
    await module().workRuns.implement(requestOf(run, unit));
  runs.update("r1", (run) => ({
    ...working(run),
    occurrences: [occurrence({ session: session("a") })],
    invocations: [
      invocation({ ...over, delegations: [delegation({ session: session("b") }), delegation()] }),
      invocation({ id: "i2" }),
    ],
  }));
  runs.update("r2", (run) => ({ ...working(run, { id: "i3", ...over }), outcome: "ended" }));
  const files = [
    ofActivity,
    ofDelegation,
    ofNobody,
    "agents/i1/x",
    "agents/i2/x",
    "agents/i3/x",
    "agents/unknown/x",
    "harness/r1/pi/x",
    "harness/r2/pi/x",
    "outgoing/r1/0/x",
  ];
  for (const file of files) {
    await mkdir(join(directory, file, ".."), { recursive: true });
    await writeFile(join(directory, file), "");
  }
  return { ...execution, left: () => files.filter((file) => existsSync(join(directory, file))) };
}

test("what a fall left is erased, and what somebody still needs stays", async (t) => {
  const { restart, left } = await leftovers(t);
  await restart();
  expect(left()).toEqual([
    ofActivity,
    ofDelegation,
    "agents/i2/x",
    "agents/unknown/x",
    "harness/r1/pi/x",
  ]);
});

test("with one damaged record, no session is erased, and nothing that may be of it", async (t) => {
  const { restart, left, database } = await leftovers(t);
  database.transaction((db) => db.run("UPDATE runs SET document = '{' WHERE id = 'r1'"));
  await restart();
  expect(left()).toEqual([
    ofActivity,
    ofDelegation,
    ofNobody,
    "agents/i1/x",
    "agents/i2/x",
    "agents/unknown/x",
    "harness/r1/pi/x",
  ]);
});
