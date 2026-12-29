import { readFileSync } from "node:fs";
import type * as Catalog from "@earendil-works/pi-ai/providers/anthropic.models";
import { expect, test, vi } from "vitest";
import { modelCatalog } from "../../../src/adapters/pi/catalog.ts";
import { readSession } from "../../../src/adapters/pi/session.ts";

// Every model of the real catalog has a price today. The sample has an answer of this one.
const id = vi.hoisted(() => "claude-later-9");
vi.mock("@earendil-works/pi-ai/providers/anthropic.models", async (importOriginal) => {
  const { ANTHROPIC_MODELS } = await importOriginal<typeof Catalog>();
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  return { ANTHROPIC_MODELS: { [id]: { ...ANTHROPIC_MODELS["claude-haiku-4-5"], id, cost } } };
});

test("the catalog says that a model has no price", () => {
  const model = modelCatalog.find({ provider: "claude-bridge", model: id });
  expect(model).toMatchObject({ id, priced: false });
});

test("an answer of a model without a price has an unknown cost", () => {
  const sample = readFileSync(new URL("../../samples/session.jsonl", import.meta.url), "utf8");
  const read = readSession(sample);
  expect(read.kind === "read" && read.messages.at(-1)).toMatchObject({ costMicroUsd: null });
});
