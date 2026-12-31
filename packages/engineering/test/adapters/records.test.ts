import { controlledClock } from "@factory/shared/controlled-clock";
import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, test } from "vitest";
import { changesIn, steps } from "../../src/adapters/records.ts";

test("the database itself refuses the same branch twice in a repository", (t) => {
  const memory = memoryDatabase(steps);
  const database = memory.open();
  t.onTestFinished(() => {
    database.close();
    memory.discard();
  });
  const changes = changesIn(database, controlledClock("2026-12-26T10:00:00.000Z"));
  const change = {
    asked: { definition: "acme/factory-definition@1", target: "app", ticketSlug: "42", footer: "" },
    repository: "acme/app",
    base: "main",
    branch: "factory/42-9f3a1c2e",
    openPullRequestAs: "draft",
    environment: { from: "target" },
    identity: null,
    startCommit: null,
    endedAt: null,
  } as const;
  changes.create("9f3a1c2e-1", change);

  const twin = { ...change, repository: "acme/App" };
  expect(() => changes.create("9f3a1c2e-2", twin)).toThrow("UNIQUE");
  expect(changes.find("9f3a1c2e-2")).toBeUndefined();
});
