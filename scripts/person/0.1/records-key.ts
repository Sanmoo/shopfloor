import { randomBytes } from "node:crypto";
import type { Part } from "../run-parts.ts";
import { areStored, store } from "../secret-store.ts";

const writes = ["RECORDS_ENCRYPTION_KEY"];

/** Encrypts the records of a failed acceptance, which anyone can download from a public repository. */
export function recordsKey(): Part {
  return {
    name: "Chave dos registros",
    writes,
    missing: () => Promise.resolve([]),
    isDone: () => areStored(writes),
    run: () => store({ RECORDS_ENCRYPTION_KEY: randomBytes(32).toString("base64") }),
  };
}
