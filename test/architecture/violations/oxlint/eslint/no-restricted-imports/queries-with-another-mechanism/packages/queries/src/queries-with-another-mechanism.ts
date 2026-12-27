import { openDatabase } from "@factory/shared/sqlite";

export const database = openDatabase("records.db", []);
