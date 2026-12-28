import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, test, vi } from "vitest";
import { recordsIn, steps } from "../../src/adapters/records.ts";

test("a revision enters together with the number of the change and the receipt", (t) => {
  const memory = memoryDatabase(steps);
  const database = memory.open();
  t.onTestFinished(() => {
    database.close();
    memory.discard();
  });
  const transaction = vi.spyOn(database, "transaction");
  const at = "2026-12-24T10:00:00.000Z";
  const revision = { number: 1, at, author: "ops", document: "{}" };
  const receipt = { id: "1-1", at, author: "ops", act: "apply", input: {} };
  recordsIn(database).configurations.create(
    { aggregate: revision, answer: { kind: "applied" }, records: [{ kind: "change" }] },
    receipt,
  );

  expect(transaction).toHaveBeenCalledTimes(1);
  expect(database.read.all("SELECT * FROM revisions")).toEqual([revision]);
  expect(database.read.one("SELECT change FROM control")).toEqual({ change: 1 });
  expect(database.read.all("SELECT id, answer FROM receipts")).toEqual([
    { id: "1-1", answer: '{"kind":"applied"}' },
  ]);
});
