import type { Database } from "../../shared/sqlite/index.ts";
import type { SlotStore } from "../application/request-slot.ts";

export function createSlotStore(database: Database): SlotStore {
  database.exec("CREATE TABLE slots (work TEXT NOT NULL) STRICT");
  return {
    countTaken: () =>
      Number(database.prepare("SELECT count(*) AS taken FROM slots").get()?.["taken"]),
    take(work) {
      database.prepare("INSERT INTO slots VALUES (?)").run(work);
    },
  };
}
