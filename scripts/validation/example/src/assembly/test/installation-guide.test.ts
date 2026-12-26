import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

await test("the configuration in the installation guide has a slot limit", () => {
  const guide = readFileSync(
    new URL("../../../docs/guides/installation.md", import.meta.url),
    "utf8",
  );
  assert.match(guide, /^slots: \d+$/m);
});
