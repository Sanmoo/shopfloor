import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../index.ts";

await test("a table keeps what was written", () => {
  const database = openDatabase(":memory:");
  database.exec(
    "CREATE TABLE notes (text TEXT NOT NULL) STRICT; INSERT INTO notes VALUES ('kept')",
  );
  assert.equal(database.prepare("SELECT text FROM notes").get()?.["text"], "kept");
});
