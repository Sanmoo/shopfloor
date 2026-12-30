#!/usr/bin/env node
// What comes before the `import` at the end runs also on an old Node, which would not read a `.ts`.
import { readFileSync } from "node:fs";
import module from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const folder = dirname(fileURLToPath(import.meta.url));
const { version: release } = JSON.parse(readFileSync(join(folder, "release.json"), "utf8"));

const { node } = process.versions;
const [major, minor, patch] = node.split(".").map(Number);
if (major === 26 && (minor > 15 || (minor === 15 && patch >= 1))) {
  // Most of a line of the CLI would be to read every `.ts` again. Without permission to write there, it only takes longer.
  module.enableCompileCache(join(folder, ".compile-cache"));
  const { main } = await import("./packages/assembly/src/main.ts");
  await main({ root: dirname(dirname(folder)), release });
} else {
  const reason = `O Node ${node} não serve. A Factory pede \`>= 26.15.1 < 27\`.`;
  const log = (entry) => {
    // oxlint-disable-next-line eslint/no-restricted-globals -- the clock of the Factory is a `.ts`
    const line = { ...entry, at: new Date().toISOString(), module: "assembly" };
    process.stderr.write(`${JSON.stringify(line)}\n`);
  };
  log({ code: "controller-starting" });
  process.stderr.write(`${reason}\n`);
  log({ code: "start-refused", reasons: [reason] });
  process.exitCode = 2;
}
