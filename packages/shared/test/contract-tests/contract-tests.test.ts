import { expect, test } from "vitest";
import { startVitest } from "vitest/node";
import { contractTests } from "../../src/contract-tests/index.ts";

type Slots = { request(): Promise<{ kind: "granted" }> };

test("a case under the wrong kind fails, and an exempted one is skipped with its reason", async () => {
  const vitest = await startVitest("test", [], {
    config: false,
    cache: false,
    root: import.meta.dirname,
    include: ["contracts.ts"],
    watch: false,
    reporters: [{}],
  });
  const results = vitest.state.getTestModules().flatMap((module) =>
    [...module.children.allTests()].map((each) => {
      const { state, errors = [], ...rest } = each.result();
      return [each.name, state, "note" in rest ? rest.note : errors[0]?.message];
    }),
  );
  await vitest.close();

  expect(results).toEqual([
    ["slots.request granted: with a free slot (stand-in)", "passed", undefined],
    [
      "slots.request full: without a free slot (stand-in)",
      "failed",
      "expected 'granted' to be 'full' // Object.is equality",
    ],
    ["slots.request granted: with a free slot (real)", "passed", undefined],
    ["slots.request full: without a free slot (real)", "skipped", "contract: it has no limit"],
  ]);
});

test("an empty group is refused", () => {
  const run = contractTests<Slots, Slots>("slots", "provided", { request: { granted: {} } });

  expect(() =>
    run("stand-in", async () => ({ request: async () => ({ kind: "granted" }) })),
  ).toThrow("slots.request: no case for granted");
});

test.each([
  ["provided", "real"],
  ["inverted", "stand-in"],
] as const)("a %s contract refuses an exemption in the %s", (direction, implementation) => {
  const run = contractTests<Slots, null>("slots", direction, {
    request: { granted: { "a case": async () => ({ kind: "granted" }) } },
  });

  expect(() => run(implementation, async () => null, { request: { granted: "why" } })).toThrow(
    "only an implementer of an inverted contract may skip a kind",
  );
});
