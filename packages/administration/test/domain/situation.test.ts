import { expect, test } from "vitest";
import { situationOf } from "../../src/domain/situation.ts";

const createdAt = "2026-12-24T10:00:00.000Z";
const closedAt = "2026-12-26T18:00:00.000Z";
const file = "records/state.json";
const wrongForm = "o conteúdo dele não tem a forma esperada";

const read = (state: object) => ({
  kind: "read" as const,
  content: Buffer.from(JSON.stringify(state)),
});

test.each([
  ["no `records/`", null, { kind: "no-records" }],
  [
    "`records/` without `state.json`",
    { kind: "unreadable" as const, reason: "o arquivo não existe" },
    { kind: "unreadable", file, reason: "o arquivo não existe" },
  ],
  [
    "a file cut in the middle",
    { kind: "read" as const, content: Buffer.from('{"format":1,"rele') },
    { kind: "unreadable", file, reason: wrongForm },
  ],
  [
    "`format` 2",
    read({ format: 2, release: "0.1.0", createdAt, closedAt: null }),
    { kind: "unreadable", file, reason: wrongForm },
  ],
  [
    "without `release`",
    read({ format: 1, createdAt, closedAt: null }),
    { kind: "unreadable", file, reason: wrongForm },
  ],
  [
    "without `createdAt`",
    read({ format: 1, release: "0.1.0", closedAt: null }),
    { kind: "unreadable", file, reason: wrongForm },
  ],
  [
    "without `closedAt`",
    read({ format: 1, release: "0.1.0", createdAt }),
    { kind: "unreadable", file, reason: wrongForm },
  ],
  [
    "of this Release, open",
    read({ format: 1, release: "0.1.0", createdAt, closedAt: null }),
    { kind: "own" },
  ],
  [
    "of this Release, closed",
    read({ format: 1, release: "0.1.0", createdAt, closedAt }),
    { kind: "own-closed", closedAt },
  ],
  [
    "of another Release, open",
    read({ format: 1, release: "0.0.9", createdAt, closedAt: null }),
    { kind: "other-open", release: "0.0.9" },
  ],
  [
    "of another Release, closed",
    read({ format: 1, release: "0.0.9", createdAt, closedAt }),
    { kind: "other-closed", release: "0.0.9", archiveAs: "0.0.9-2026-12-24T10:00:00.000Z" },
  ],
])("whose records are these: %s", (_name, found, situation) => {
  expect(situationOf(found, "0.1.0")).toEqual(situation);
});
