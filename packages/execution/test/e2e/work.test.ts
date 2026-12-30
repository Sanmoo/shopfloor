import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { expect, test, vi } from "vitest";
import { requestOf } from "../request.ts";
import { executionFor } from "./execution.ts";

test("a start and an environment wake the loop, which was asleep", async (t) => {
  const { module, runs, definitionContent } = await executionFor(t);
  definitionContent.keep(sampleDefinition());
  const { workRuns, runControl } = module();
  module().start();
  // The clock does not move: nothing but the wake makes the loop look again.
  await new Promise((resolve) => setImmediate(resolve));
  await workRuns.implement(requestOf("r1", "u1"));
  const need = await vi.waitFor(() => {
    const asked = runs.find("r1")!.need;
    expect(asked).not.toBeNull();
    return asked!;
  });
  await vi.waitFor(() => expect(runs.find("r1")!.occurrences[0]!.delay).not.toBeNull());
  await runControl.provideEnvironment({ run: "r1", need, allocation: "a1" });
  await vi.waitFor(() => expect(runs.find("r1")!.sandbox?.resource).toMatch("sandbox-of-"));
});
