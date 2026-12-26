import type { Database } from "../shared/sqlite/index.ts";

export function createDefinition(database: Database) {
  database.exec("CREATE TABLE versions (name TEXT NOT NULL) STRICT");
  return {
    add: (name: string) => database.prepare("INSERT INTO versions VALUES (?)").run(name),
    names: () =>
      database
        .prepare("SELECT name FROM versions")
        .all()
        .map((row) => row["name"]),
  };
}
