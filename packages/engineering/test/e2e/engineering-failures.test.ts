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

type Work = typeof w1;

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
    async damage(what) {
      failures.kept = { failures: [], unreadable: [{ what, id: w1.unit }] };
      return w1.unit;
    },
  };
});

engineeringFailuresContractTests("real", async (t) => {
  const place = await engineeringFor(t);
  const { definitionContent, module, clock, operatingCondition } = place;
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
    async damage(what) {
      await module().workUnits.register(w1);
      place.damage(what, w1.unit);
      return w1.unit;
    },
  };
});

test("a damaged record holds only its own unit, and a Change keeps its name", async (t) => {
  const { definitionContent, module, damage } = await engineeringFor(t);
  definitionContent.keep(definition);
  const { workUnits, engineeringFailures, changeSituation, readinessSituation, recordsClosure } =
    module();
  await workUnits.register(w1);
  damage("a Mudança", w1.unit);

  await expect(workUnits.register(w1)).rejects.toThrow(
    `changes: the document of ${w1.unit} cannot be read`,
  );
  const twin = { ...w1, unit: "9f3a1c2e-0000-4000-8000-000000000000" };
  expect(await workUnits.register(twin)).toEqual({ kind: "name-taken" });
  const others = ["0b1c2d3e", "0c1d2e3f", "0d1e2f3a", "0e1f2a3b"].map((start, index) => ({
    ...w1,
    unit: `${start}-0000-4000-8000-000000000000`,
    ticketSlug: String(43 + index),
  }));
  const [w2, w3, w4, whole] = others as [Work, Work, Work, Work];
  const registered = { kind: "registered", branch: "factory/43-0b1c2d3e" };
  expect(await workUnits.register(w2)).toEqual(registered);
  for (const each of [w3, w4, whole]) await workUnits.register(each);
  damage("a Publicação", w2.unit);
  damage("o PR", w3.unit);
  damage("o comentário", w4.unit);
  expect((await engineeringFailures.list()).unreadable).toEqual([
    { what: "a Mudança", id: w1.unit },
    { what: "a Publicação", id: w2.unit },
    { what: "o PR", id: w3.unit },
    { what: "o comentário", id: w4.unit },
  ]);
  for (const { unit } of [w1, w2, w3, w4])
    for (const situation of [changeSituation, readinessSituation])
      expect(await situation.read({ unit })).toEqual({ kind: "unreadable" });
  for (const situation of [changeSituation, readinessSituation])
    expect(await situation.read({ unit: whole.unit })).toMatchObject({ kind: "known" });

  // Who ends one, whatever is damaged beside its Change, is not held by it.
  const endedAt = "2026-12-26T10:00:00.000Z";
  for (const { unit } of [w2, w3, w4])
    expect(await workUnits.end({ unit, endedAt })).toEqual({ kind: "recorded" });
  const subjects = ["42-9f3a1c2e", "43-0b1c2d3e", "44-0c1d2e3f", "45-0d1e2f3a"].map(
    (name) => `Trabalho factory/${name}`,
  );
  const action = "Siga «Registro estragado», no guia de instalação.";
  expect(await recordsClosure.check()).toEqual({
    kind: "pending",
    items: [
      {
        subject: "Trabalho factory/46-0e1f2a3b",
        cause: "O Trabalho não terminou.",
        action: "Inicie o Controlador e espere o fim dele, ou cancele-o.",
      },
      ...subjects.map((subject) => ({
        subject,
        cause: "Um registro de Engenharia não pode ser lido.",
        action,
      })),
    ],
  });
  await workUnits.end({ unit: whole.unit, endedAt });
  expect(await recordsClosure.check()).toEqual({
    kind: "inconclusive",
    reason: [...subjects.map((each) => `${each}: um registro não pode ser lido.`), action].join(
      " ",
    ),
  });
});
