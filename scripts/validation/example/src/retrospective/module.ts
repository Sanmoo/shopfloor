import type { SlotAnswer } from "../resources/api/slots.ts";
import type { Database } from "../shared/sqlite/index.ts";
import { measureRefusals } from "./application/measure-refusals.ts";

export function createRetrospective(database: Database) {
  database.exec("CREATE TABLE measures (refusals REAL NOT NULL) STRICT");
  return {
    measure(answers: readonly SlotAnswer[]) {
      database.prepare("INSERT INTO measures VALUES (?)").run(measureRefusals(answers));
    },
  };
}
