import assert from "node:assert/strict";
import { test } from "node:test";
import { commandName } from "../command.ts";

await test("no argument asks for help", () => {
  assert.equal(commandName([]), "help");
  assert.equal(commandName(["status"]), "status");
});
