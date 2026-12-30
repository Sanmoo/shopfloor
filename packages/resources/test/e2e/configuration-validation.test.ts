import { configurationValidationContractTests } from "@factory/administration/api-test/configuration-validation";
import { expect, test } from "vitest";
import { lizard } from "../neighbors.ts";
import { damage, offered, s1 } from "./resources.ts";

const main = lizard("main", 1);
const configured = (...sandboxProviders: (typeof main)[]) => ({
  references: ["lizard-key"],
  sandboxProviders,
});
const current = configured(main);
const otherRegion = configured({ ...main, region: "eu-west-1" });

configurationValidationContractTests(
  "real",
  async (t) => {
    const { module, neighbors } = await offered(t);
    return {
      validation: module.configurationValidation,
      whileUnchanged: (work) => neighbors.configurationHold.whileUnchanged(work),
      fits: async () => ({ candidate: configured({ ...main, size: "big" }), current }),
      breaks: async () => ({ candidate: otherRegion, current }),
      cannotRead: async () => ({ candidate: current, current }),
    };
  },
  {
    validate: {
      inconclusive: "it only reads its own records, and a database that cannot be read is a defect",
    },
  },
);

test("of a sandbox that is over, only the slot still holds the provider", async (t) => {
  const { module, resource, clock } = await offered(t);
  await module.sandboxes.releaseUse({ resource });
  await module.sandboxPreservation.release({ resource });
  await clock.advance(10_000);
  const { configurationValidation, slots } = module;
  const taken = { candidate: configured(), current };
  expect(await configurationValidation.validate(taken)).toMatchObject({
    problems: [{ affected: ["Vaga s1"] }],
  });
  await slots.end(s1);
  expect(await configurationValidation.validate(taken)).toEqual({ kind: "compatible" });
});

test("a slot that is ending holds the provider until the proof that the machine stopped", async (t) => {
  const { module, resource, clock } = await offered(t);
  const { configurationValidation, slots } = module;
  const taken = { candidate: configured(), current };
  await slots.end(s1);
  expect(await configurationValidation.validate(taken)).toMatchObject({
    problems: [{ affected: [`Recurso ${resource}`, "Vaga s1"] }],
  });
  await clock.advance(10_000);
  expect(await configurationValidation.validate(taken)).toEqual({ kind: "compatible" });
});

test("a slot without a sandbox, and one whose record is damaged, hold the provider too", async (t) => {
  const place = await offered(t);
  const { module, resource, neighbors } = place;
  const other = lizard("other", 1);
  neighbors.sandboxProviders.values = { providers: [main, other] };
  await module.slots.request({ id: "s2", owner: { type: "work", unit: "W2" } });
  damage(t, place, "resources");
  const { configurationValidation } = await place.open();
  const answer = await configurationValidation.validate({
    candidate: configured(),
    current: configured(main, other),
  });
  expect(answer).toMatchObject({
    problems: [{ affected: [`Recurso ${resource}`, "Vaga s1"] }, { affected: ["Vaga s2"] }],
  });
});
