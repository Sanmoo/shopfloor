import { afterEach, beforeEach, expect, test } from "vitest";
import { once, received, receiptsTable, type Receipt } from "../../src/receipts/index.ts";
import { memoryDatabase, type Database, type MemoryDatabase } from "../../src/sqlite/index.ts";

type Answer = { kind: "accepted"; unit: string } | { kind: "refused" };

const receipt: Receipt = {
  id: "e1-0001",
  at: "2026-12-24T10:00:00.000Z",
  author: "ana",
  act: "resume",
  input: { unit: "w1", limits: { minutes: 5, attempts: 2 }, note: undefined },
};
const accepted: Answer = { kind: "accepted", unit: "w1" };

let records: MemoryDatabase;
let db: Database;
beforeEach(() => {
  records = memoryDatabase([`${receiptsTable}; CREATE TABLE effects (name TEXT) STRICT`]);
  db = records.open();
});
afterEach(() => {
  db.close();
  records.discard();
});

const give = (given: Receipt, answer: Answer = accepted) =>
  db.transaction((tx) =>
    once<Answer>(tx, given, () => {
      tx.run("INSERT INTO effects VALUES (?)", given.act);
      return answer;
    }),
  );
const effects = () => db.read.all("SELECT name FROM effects").length;

test("a new command has its effect, and is kept in the order of arrival", () => {
  expect(received(db.read, receipt)).toBeUndefined();
  expect(give(receipt)).toEqual(accepted);
  expect(give({ ...receipt, id: "e1-0000", author: null }, { kind: "refused" })).toEqual({
    kind: "refused",
  });

  expect(effects()).toBe(2);
  const { input, ...rest } = receipt;
  const kept = { ...rest, input: JSON.stringify(input), answer: JSON.stringify(accepted) };
  expect(db.read.all("SELECT * FROM receipts ORDER BY position")).toEqual([
    { position: 1, ...kept },
    { position: 2, ...kept, id: "e1-0000", author: null, answer: '{"kind":"refused"}' },
  ]);
});

test("a repeated command gets the kept answer, also after a restart, without a second effect", () => {
  give(receipt);
  db.close();
  db = records.open();

  expect(give({ ...receipt, at: "2026-12-24T11:00:00.000Z" }, { kind: "refused" })).toEqual(
    accepted,
  );
  expect(received(db.read, receipt)).toEqual(accepted);
  expect(effects()).toBe(1);
});

test("the same keys in another order are the same content", () => {
  give(receipt);
  const input = { limits: { attempts: 2, minutes: 5 }, unit: "w1" };

  expect(give({ ...receipt, input }, { kind: "refused" })).toEqual(accepted);
});

test.each([
  ["act", { act: "cancel" }],
  ["content", { input: { unit: "w1", limits: { minutes: 6, attempts: 2 } } }],
])("the same identity with another %s is a conflict, without effect", (_, change) => {
  give(receipt);

  expect(give({ ...receipt, ...change })).toEqual({ kind: "conflict" });
  expect(received(db.read, { ...receipt, ...change })).toEqual({ kind: "conflict" });
  expect(effects()).toBe(1);
  expect(received(db.read, receipt)).toEqual(accepted);
});

test("work that throws keeps nothing, and the command is still new", () => {
  const work = (): Answer => {
    throw new Error("broken");
  };

  expect(() => db.transaction((tx) => once(tx, receipt, work))).toThrow("broken");
  expect(received(db.read, receipt)).toBeUndefined();
  expect(give(receipt)).toEqual(accepted);
});
