import type { Database } from "../shared/sqlite/index.ts";

export function createExecution(database: Database) {
  database.exec("CREATE TABLE attempts (name TEXT NOT NULL) STRICT");
  return {
    add: (name: string) => database.prepare("INSERT INTO attempts VALUES (?)").run(name),
    names: () =>
      database
        .prepare("SELECT name FROM attempts")
        .all()
        .map((row) => row["name"]),
  };
}
