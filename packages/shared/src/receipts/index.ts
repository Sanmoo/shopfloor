import { isDeepStrictEqual } from "node:util";
import type { Connection, Reader } from "../sqlite/index.ts";

export type Receipt = {
  id: string;
  at: string;
  author: string | null;
  act: string;
  input: object;
};

/** The answer already given to this command. For an act that prepares something before the transaction. */
export function received<A extends { kind: string }>(
  db: Reader,
  receipt: Receipt,
): A | { kind: "conflict" } | undefined {
  const kept = db.one("SELECT act, input, answer FROM receipts WHERE id = ?", receipt.id);
  if (kept === undefined) return undefined;
  // Compared as it was kept: JSON leaves out what is `undefined`.
  const input: unknown = JSON.parse(JSON.stringify(receipt.input));
  const isSame =
    kept["act"] === receipt.act && isDeepStrictEqual(JSON.parse(String(kept["input"])), input);
  return isSame ? (JSON.parse(String(kept["answer"])) as A) : { kind: "conflict" };
}

/** Inside the transaction of the effect. A new identity runs `work` and keeps the answer; a known one answers what it kept. */
export function once<A extends { kind: string }>(
  db: Connection,
  receipt: Receipt,
  work: () => A,
): A | { kind: "conflict" } {
  const known = received<A>(db, receipt);
  if (known !== undefined) return known;
  const answer = work();
  const { id, at, author, act, input } = receipt;
  db.run(
    "INSERT INTO receipts (id, at, author, act, input, answer) VALUES (?, ?, ?, ?, ?, ?)",
    id,
    at,
    author,
    act,
    JSON.stringify(input),
    JSON.stringify(answer),
  );
  return answer;
}

/** SQL of the table, for the first step of each module. */
export const receiptsTable: string = `
  CREATE TABLE receipts (
    position INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    at TEXT NOT NULL,
    author TEXT,
    act TEXT NOT NULL,
    input TEXT NOT NULL,
    answer TEXT NOT NULL
  ) STRICT;
`;
