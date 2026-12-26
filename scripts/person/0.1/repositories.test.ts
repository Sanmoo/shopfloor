import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeMachine } from "../fake-machine.ts";
import { fakeTerminal } from "../fake-terminal.ts";
import { missingRepositories, repositories } from "./repositories.ts";

await test("creates only the repositories that do not exist, each with its visibility", async (t) => {
  const machine = fakeMachine(t, { repositories: { "shopfloor-proofs": "PRIVATE" } });
  const part = repositories(fakeTerminal());
  assert.equal(await part.isDone(), false);
  assert.deepEqual(await missingRepositories(), [
    "o repositório Sanmoo/shopfloor-acceptance",
    "o repositório Sanmoo/shopfloor-acceptance-definition",
  ]);

  await part.run();

  const created = machine.ghCalls().filter(({ args }) => args[1] === "create");
  assert.deepEqual(
    created.map(({ args }) => args),
    [
      ["repo", "create", "Sanmoo/shopfloor-acceptance", "--public"],
      ["repo", "create", "Sanmoo/shopfloor-acceptance-definition", "--private"],
    ],
  );
  assert.equal(await part.isDone(), true);
  assert.deepEqual(await missingRepositories(), []);
});

await test("a repository with the wrong visibility is refused, and not changed", async (t) => {
  fakeMachine(t, {
    repositories: {
      "shopfloor-acceptance": "PUBLIC",
      "shopfloor-acceptance-definition": "PUBLIC",
      "shopfloor-proofs": "PRIVATE",
    },
  });
  const part = repositories(fakeTerminal());
  assert.equal(await part.isDone(), false);
  await assert.rejects(part.run(), /shopfloor-acceptance-definition já existe e não é privado/);
});
