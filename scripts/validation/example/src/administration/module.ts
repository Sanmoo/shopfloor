import type { Database } from "../shared/sqlite/index.ts";

export function createAdministration(database: Database) {
  database.exec("CREATE TABLE conditions (name TEXT NOT NULL) STRICT");
  return {
    add: (name: string) => database.prepare("INSERT INTO conditions VALUES (?)").run(name),
    names: () =>
      database
        .prepare("SELECT name FROM conditions")
        .all()
        .map((row) => row["name"]),
  };
}
