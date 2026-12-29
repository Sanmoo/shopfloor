import { expect, test } from "vitest";
import { modelCatalog } from "../../../src/adapters/pi/catalog.ts";

test("knows a model of the bridge, its price and its levels", () => {
  expect(modelCatalog.find({ provider: "claude-bridge", model: "claude-sonnet-5-6" })).toEqual({
    provider: "claude-bridge",
    id: "claude-sonnet-5-6",
    reasoning: ["low", "medium", "high", "xhigh", "max"],
    priced: true,
  });
});

test.each([
  { what: "an id that ends in a date", model: "claude-haiku-4-5-20251001" },
  { what: "a model of a later Release", model: "claude-later-9" },
  { what: "another provider", provider: "anthropic", model: "claude-sonnet-5-6" },
])("does not know $what", ({ provider = "claude-bridge", model }) => {
  expect(modelCatalog.find({ provider, model })).toBeNull();
});

test("only the bridge has a table of signals", () => {
  expect(modelCatalog.supports("claude-bridge")).toBe(true);
  expect(modelCatalog.supports("anthropic")).toBe(false);
});
