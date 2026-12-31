import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { readSession } from "../../../src/adapters/pi/session.ts";

// Recorded by Pi 1.11.0 with its faux provider, under the provider and the models of the bridge.
const sample = readFileSync(new URL("../../samples/session.jsonl", import.meta.url), "utf8");

// The prices, in micro-dollars per token. claude-sonnet-5-6: input 2, output 10, cache read 0.1 and
// cache write of one hour 4. claude-haiku-5-5: 0.1, 0.5, 0.01 and 0.2.
const counted = [
  { what: "an answer: 3 in, 9 out, 1000 written to the cache", id: "12b30e9c", cost: 4096 },
  { what: "an answer: 1 in, 1001 read from the cache", id: "8f4d3ff5", cost: 103 },
  { what: "a script that called a model, at the price Pi recorded", id: "09dd52fc", cost: 4 },
  { what: "a result refused because it did not come alone", id: "2d4e3de3", cost: 20 },
  { what: "a result of the wrong form", id: "f7671ffc", cost: 20 },
  { what: "the result", id: "bcae2026", cost: 20, delivers: true },
  { what: "a compaction, by the model in use", id: "de7b426d", cost: 15 },
  { what: "an error in the middle of an answer, without tokens", id: "773321fb", cost: null },
  { what: "an error with tokens and no content", id: "63d306ac", cost: 1 },
  { what: "an answer interrupted before its first word", id: "734955b2", cost: null },
  { what: "a summary of a branch", id: "7f4aef0c", cost: 100 },
  { what: "a model that is not in the catalog", id: "fdfeccaf", cost: null },
];

test.each(counted)("counts $what", ({ id, cost, delivers = false }) => {
  const read = readSession(sample);
  expect(read.kind === "read" && read.messages.find((message) => message.id === id)).toEqual({
    session: "01a2c406-b25c-77f0-b485-c4f47b4b6474",
    id,
    costMicroUsd: cost,
    delivers,
  });
});

test("counts in the order of the file, without the request that the provider refused", () => {
  const read = readSession(sample);
  expect(read.kind === "read" && read.messages.map(({ id }) => id)).toEqual(
    counted.map(({ id }) => id),
  );
});

test.each([
  { what: "cut in the middle", text: sample.slice(0, sample.length / 2) },
  { what: "without its first line", text: sample.slice(sample.indexOf("\n") + 1) },
  { what: "empty", text: "" },
  { what: "with a use in another form", text: sample.replace('"cacheRead"', '"cached"') },
  { what: "with a negative cost", text: sample.replace('"total":0.0000035', '"total":-0.0000035') },
  {
    what: "with a compaction whose use has another form",
    text: sample.replace('"input":100,', '"in":100,'),
  },
])("a session $what is unreadable", ({ text }) => {
  expect(readSession(text)).toEqual({ kind: "unreadable" });
});
