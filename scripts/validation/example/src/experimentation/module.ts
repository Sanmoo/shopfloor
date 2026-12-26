import type { Database } from "../shared/sqlite/index.ts";

export function createExperimentation(database: Database) {
  database.exec("CREATE TABLE experiments (name TEXT NOT NULL) STRICT");
  return {
    add: (name: string) => database.prepare("INSERT INTO experiments VALUES (?)").run(name),
    names: () =>
      database
        .prepare("SELECT name FROM experiments")
        .all()
        .map((row) => row["name"]),
  };
}
