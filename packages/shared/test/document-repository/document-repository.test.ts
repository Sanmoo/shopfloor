import { afterEach, beforeEach, expect, test } from "vitest";
import { controlledClock } from "../../src/controlled-clock/index.ts";
import {
  documentRepository,
  type Decided,
  type DocumentRepository,
} from "../../src/document-repository/index.ts";
import { receiptsTable, type Receipt } from "../../src/receipts/index.ts";
import { memoryDatabase, type Database, type MemoryDatabase } from "../../src/sqlite/index.ts";
import { saveFailure } from "../../src/work-loop/failures.ts";
import { failures, failuresTable } from "../../src/work-loop/index.ts";

type Unit = { state: "active" | "ended"; notices: readonly string[] };
type Answer = { kind: "accepted" } | { kind: "ended"; notices: number };
type Own = { kind: "history"; fact: string } | { kind: "broken" };

const receipt: Receipt = {
  id: "e1-0001",
  at: "2026-12-24T10:00:00.000Z",
  author: "ana",
  act: "end",
  input: { unit: "w1" },
};
const active: Unit = { state: "active", notices: ["first"] };
const accepted: Decided<Unit, Answer, Own> = { aggregate: active, answer: { kind: "accepted" } };
const end = ({ notices }: Unit): Decided<Unit, Answer, Own> => ({
  aggregate: { state: "ended", notices },
  answer: { kind: "ended", notices: notices.length },
  records: [{ kind: "history", fact: "ended" }],
});

let memory: MemoryDatabase;
let db: Database;
let units: DocumentRepository<Unit, Own>;
beforeEach(() => {
  memory = memoryDatabase([
    `${receiptsTable} ${failuresTable}
     CREATE TABLE units (id TEXT PRIMARY KEY, document TEXT NOT NULL, state TEXT, notices INTEGER) STRICT;
     CREATE TABLE history (unit TEXT, fact TEXT) STRICT;`,
  ]);
  db = memory.open();
  units = documentRepository<Unit, Own>({
    database: db,
    clock: controlledClock("2026-12-24T10:00:00.000Z"),
    table: "units",
    columns: ({ state, notices }) => ({ state, notices: notices.length }),
    apply(tx, record, id) {
      if (record.kind === "broken") throw new Error("broken");
      tx.run("INSERT INTO history VALUES (?, ?)", id, record.fact);
    },
  });
});
afterEach(() => {
  db.close();
  memory.discard();
});

const countOf = (table: string) => db.read.all(`SELECT * FROM ${table}`).length;

test("an aggregate is created, found, updated and searched by its columns", () => {
  expect(units.find("w1")).toBeUndefined();
  expect(units.create("w1", accepted)).toEqual({ kind: "accepted" });
  units.create("w2", accepted);
  expect(units.find("w1")).toEqual(active);

  expect(units.update("w1", end)).toEqual({ kind: "ended", notices: 1 });

  const ended = { state: "ended", notices: ["first"] };
  expect(units.find("w1")).toEqual(ended);
  expect(units.where("state = ? AND notices = ?", "ended", 1)).toEqual([
    { id: "w1", aggregate: ended },
  ]);
  expect(units.where("state = 'active'")).toEqual([{ id: "w2", aggregate: active }]);
  expect(db.read.all("SELECT * FROM history")).toEqual([{ unit: "w1", fact: "ended" }]);
});

test("creating what exists, or updating what does not, throws and leaves nothing", () => {
  units.create("w1", accepted);

  expect(() => units.create("w1", end(active), receipt)).toThrow("UNIQUE");
  expect(() => units.update("w2", end, receipt)).toThrow("units: w2 does not exist");

  expect(units.where("TRUE")).toEqual([{ id: "w1", aggregate: active }]);
  expect(countOf("history")).toBe(0);
  expect(countOf("receipts")).toBe(0);
});

test.each<[string, (current: Unit) => Decided<Unit, Answer, Own>]>([
  [
    "`decide`",
    () => {
      throw new Error("broken");
    },
  ],
  [
    "a record",
    (current) => ({
      ...end(current),
      records: [{ kind: "history", fact: "ended" }, { kind: "broken" }],
    }),
  ],
])("an exception in %s undoes the document, the records and the receipt", (_, decide) => {
  units.create("w1", accepted);

  expect(() => units.update("w1", decide, receipt)).toThrow("broken");

  expect(units.find("w1")).toEqual(active);
  expect(units.where("state = 'active'")).toHaveLength(1);
  expect(countOf("history")).toBe(0);
  expect(countOf("receipts")).toBe(0);
});

test("a repeated `create` gets the kept answer, and creates nothing", () => {
  units.create("w1", accepted, receipt);

  expect(units.create("w1", end(active), receipt)).toEqual({ kind: "accepted" });

  expect(units.find("w1")).toEqual(active);
  expect(countOf("history")).toBe(0);
});

test("a repeated `update` gets the kept answer, and does not decide again", () => {
  units.create("w1", accepted);
  units.update("w1", end, receipt);

  const answer = units.update("w1", () => accepted, receipt);

  expect(answer).toEqual({ kind: "ended", notices: 1 });
  expect(units.find("w1")).toEqual({ state: "ended", notices: ["first"] });
  expect(countOf("history")).toBe(1);
});

test("the same identity with another act is a conflict, without effect", () => {
  units.create("w1", accepted, receipt);
  const other = { ...receipt, act: "resume" };

  expect(units.create("w2", accepted, other)).toEqual({ kind: "conflict" });
  expect(units.update("w1", end, other)).toEqual({ kind: "conflict" });

  expect(units.where("TRUE")).toEqual([{ id: "w1", aggregate: active }]);
  expect(countOf("history")).toBe(0);
});

test("a damaged document throws in `find`, and does not hide the good ones in `where`", () => {
  units.create("w1", accepted);
  units.create("w2", accepted);
  db.transaction((tx) => tx.run(`UPDATE units SET document = '{"state":' WHERE id = 'w1'`));

  expect(() => units.find("w1")).toThrow(
    expect.objectContaining({
      name: "DamagedDocument",
      message: "units: the document of w1 cannot be read",
    }),
  );
  expect(units.where("state = 'active' ORDER BY id")).toEqual([
    { id: "w1", damaged: true },
    { id: "w2", aggregate: active },
  ]);
});

test("a decision renews and forgets failures of the loop", () => {
  const failure = { times: 6, firstAt: "2026-12-23T10:00:00.000Z", message: "broken" };
  for (const object of ["w1", "w2", "w3"])
    saveFailure(db, { ...failure, object, operation: "publish", nextAt: failure.firstAt });

  units.create("w1", {
    ...accepted,
    records: [
      { kind: "renew", object: "w1", operation: "publish" },
      { kind: "forget", object: "w2" },
    ],
  });

  expect(failures(db).map(({ object, times, nextAt }) => [object, times, nextAt])).toEqual([
    ["w1", 0, "2026-12-24T10:00:00.000Z"],
    ["w3", 6, "2026-12-23T10:00:00.000Z"],
  ]);
});
