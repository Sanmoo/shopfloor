import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fakeMachine } from "./fake-machine.ts";
import { areStored, store } from "./secret-store.ts";

const mode = (path: string): number => statSync(path).mode & 0o777;

await test("a secret reaches gh by standard input, never by argument, and is kept locally for the owner only", async (t) => {
  const machine = fakeMachine(t);
  assert.equal(await areStored(["LIZARD_API_KEY"]), false);
  await store({ LIZARD_API_KEY: "liz_segredo" });

  const set = machine.ghCalls().filter(({ args }) => args[1] === "set");
  assert.deepEqual(set, [
    {
      args: ["secret", "set", "LIZARD_API_KEY", "--env", "release", "--repo", "Sanmoo/shopfloor"],
      stdin: "liz_segredo",
    },
  ]);
  const copy = join(machine.copies, "LIZARD_API_KEY");
  assert.equal(readFileSync(copy, "utf8"), "liz_segredo");
  assert.equal(mode(machine.copies), 0o700);
  assert.equal(mode(copy), 0o600);
  assert.equal(await areStored(["LIZARD_API_KEY"]), true);
});

await test("the Anthropic token has no local copy", async (t) => {
  const machine = fakeMachine(t);
  await store({ CLAUDE_CODE_OAUTH_TOKEN: "segredo" });
  assert.equal(existsSync(join(machine.copies, "CLAUDE_CODE_OAUTH_TOKEN")), false);
  assert.equal(await areStored(["CLAUDE_CODE_OAUTH_TOKEN"]), true);
});

await test("a secret in GitHub without its local copy is not stored", async (t) => {
  fakeMachine(t, { secrets: ["LIZARD_API_KEY"] });
  assert.equal(await areStored(["LIZARD_API_KEY"]), false);
});

await test("when GitHub refuses a replacement, the old copy stays and the secret stops counting as stored", async (t) => {
  const machine = fakeMachine(t);
  await store({ LIZARD_API_KEY: "velha" });
  machine.breakGh("secret set");
  await assert.rejects(store({ LIZARD_API_KEY: "nova" }), /gh secret set.*HTTP 500/s);
  assert.equal(readFileSync(join(machine.copies, "LIZARD_API_KEY"), "utf8"), "velha");
  machine.breakGh();
  assert.equal(await areStored(["LIZARD_API_KEY"]), false);
});
