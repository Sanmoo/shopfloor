import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { expect, test } from "vitest";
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
  return {
    failures,
    async damageChange() {
      failures.kept = { failures: [], unreadable: [{ what: "a Mudança", id: w1.unit }] };
      return w1.unit;
    },
  };
});

engineeringFailuresContractTests("real", async (t) => {
  const { definitionContent, module, damageChange } = await engineeringFor(t);
  definitionContent.keep(definition);
  return {
    failures: module().engineeringFailures,
    async damageChange() {
      await module().workUnits.register(w1);
      damageChange(w1.unit);
      return w1.unit;
    },
  };
});

test("a damaged Change keeps its name and holds only its own unit", async (t) => {
  const { definitionContent, module, damageChange } = await engineeringFor(t);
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
  expect((await engineeringFailures.list()).unreadable).toEqual([
    { what: "a Mudança", id: w1.unit },
  ]);
});
