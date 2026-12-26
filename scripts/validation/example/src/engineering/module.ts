import type { Database } from "../shared/sqlite/index.ts";

export function createEngineering(database: Database) {
  database.exec("CREATE TABLE work_units (name TEXT NOT NULL) STRICT");
  return {
    add: (name: string) => database.prepare("INSERT INTO work_units VALUES (?)").run(name),
    names: () =>
      database
        .prepare("SELECT name FROM work_units")
        .all()
        .map((row) => row["name"]),
  };
}
