import { openDatabase } from "../shared/sqlite/index.ts";

export const database = openDatabase("records.db", []);
