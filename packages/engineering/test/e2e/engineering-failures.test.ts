import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { assert, expect, test, vi } from "vitest";
import {
  engineeringFailuresContractTests,
  engineeringFailuresStandIn,
} from "../../api-test/engineering-failures.ts";
import { engineeringFor } from "./engineering.ts";

const definition = sampleDefinition();
const w1 = {
  unit: "9f3a1c2e-5b7d-4c1e-8a90-1d2e3f4a5b6c",
  definition: definition.version,
  target: "shop",
  ticketSlug: "42",
  footer: "Refs #42",
};

engineeringFailuresContractTests("stand-in", async () => {
  const failures = engineeringFailuresStandIn();
  const failure = {
    object: "repository/777",
    operation: "copy",
    times: 1,
    firstAt: "2026-12-26T10:00:00.000Z",
    nextAt: "2026-12-26T10:00:01.000Z",
    message: "Error: broken",
    exhausted: false,
  };
  return {
    failures,
    fail: async () => void (failures.kept = { failures: [failure], unreadable: [] }),
    advance: async () => void (failures.kept = { failures: [], unreadable: [] }),
    async damageChange() {
      failures.kept = { failures: [], unreadable: [{ what: "a Mudança", id: w1.unit }] };
      return w1.unit;
    },
  };
});

engineeringFailuresContractTests("real", async (t) => {
  const place = await engineeringFor(t);
  const { definitionContent, module, damageChange, clock, operatingCondition } = place;
  definitionContent.keep(definition);
  let answer: Promise<unknown>;
  return {
    failures: module().engineeringFailures,
    async fail() {
      await place.publish("acme/shop", 777);
      await module().workUnits.register(w1);
      vi.spyOn(operatingCondition, "check").mockRejectedValueOnce(new Error("broken"));
      module().start();
      answer = place.bring(w1.unit);
      const { engineeringFailures } = module();
      const isListed = async () => assert((await engineeringFailures.list()).failures.length > 0);
      await vi.waitFor(isListed, { timeout: 9_000 });
    },
    async advance() {
      await clock.advance(1000);
      await answer;
    },
    async damageChange() {
      await module().workUnits.register(w1);
      damageChange(w1.unit);
      return w1.unit;
    },
  };
});

test("a damaged record holds only its own unit, and a Change keeps its name", async (t) => {
  const { definitionContent, module, damageChange, database } = await engineeringFor(t);
  definitionContent.keep(definition);
  const { workUnits, engineeringFailures } = module();
  await workUnits.register(w1);
  damageChange(w1.unit);

  await expect(workUnits.register(w1)).rejects.toThrow(
    `changes: the document of ${w1.unit} cannot be read`,
  );
  const twin = { ...w1, unit: "9f3a1c2e-0000-4000-8000-000000000000" };
  expect(await workUnits.register(twin)).toEqual({ kind: "name-taken" });
  const w2 = { ...w1, unit: "0b1c2d3e-0000-4000-8000-000000000000", ticketSlug: "43" };
  const registered = { kind: "registered", branch: "factory/43-0b1c2d3e" };
  expect(await workUnits.register(w2)).toEqual(registered);
  const w3 = { ...w1, unit: "0c1d2e3f-0000-4000-8000-000000000000", ticketSlug: "44" };
  await workUnits.register(w3);
  const w4 = { ...w1, unit: "0d1e2f3a-0000-4000-8000-000000000000", ticketSlug: "45" };
  await workUnits.register(w4);
  database.transaction((db) => {
    db.run(
      "INSERT INTO publications (id, document, unit, is_open, is_owing) VALUES (?, 'x', ?, 1, 0)",
      `${w2.unit}/r1/1`,
      w2.unit,
    );
    db.run("INSERT INTO comments (id, document) VALUES (?, 'x')", w4.unit);
    db.run("INSERT INTO pull_requests (id, document, node) VALUES (?, 'x', 'PR_1')", w3.unit);
  });
  expect((await engineeringFailures.list()).unreadable).toEqual([
    { what: "a Mudança", id: w1.unit },
    { what: "a Publicação", id: w2.unit },
    { what: "o PR", id: w3.unit },
    { what: "o comentário", id: w4.unit },
  ]);
  const { changeSituation, readinessSituation } = module();
  for (const { unit } of [w1, w2, w3, w4])
    for (const situation of [changeSituation, readinessSituation])
      expect(await situation.read({ unit })).toEqual({ kind: "unreadable" });
  // Who ends one, whatever is damaged beside its Change, is not held by it.
  for (const { unit } of [w2, w3, w4])
    expect(await workUnits.end({ unit, endedAt: "2026-12-26T10:00:00.000Z" })).toEqual({
      kind: "recorded",
    });
});
