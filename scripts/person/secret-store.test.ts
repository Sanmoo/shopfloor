import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { areStored, store } from "./secret-store.ts";

/** Keeps the names of the secrets, and writes what it received. With a `broken` file beside it, `secret set` fails. */
const gh = `#!${process.execPath}
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const here = import.meta.dirname;
const args = process.argv.slice(2);
const names = JSON.parse(readFileSync(here + "/names", "utf8"));
if (args[1] === "list") console.log(JSON.stringify(names.map((name) => ({ name }))));
else if (existsSync(here + "/broken")) { console.error("HTTP 500"); process.exit(1); }
else {
  writeFileSync(here + "/names", JSON.stringify([...names, args[2]]));
  appendFileSync(here + "/received", JSON.stringify({ args, stdin: readFileSync(0, "utf8") }));
}
`;

/** Points PATH and HOME to a folder where `gh` is the only program: the real one is out of reach. */
function fakeMachine(t: TestContext, secrets: readonly string[] = []) {
  const home = mkdtempSync(join(tmpdir(), "person-"));
  writeFileSync(join(home, "gh"), gh, { mode: 0o755 });
  writeFileSync(join(home, "names"), JSON.stringify(secrets));
  const { PATH, HOME } = process.env;
  Object.assign(process.env, { PATH: home, HOME: home });
  t.after(() => {
    Object.assign(process.env, { PATH, HOME });
    rmSync(home, { recursive: true });
  });
  return { home, copies: join(home, ".config/shopfloor-acceptance") };
}

const mode = (path: string): number => statSync(path).mode & 0o777;

await test("a secret reaches gh by standard input, never by argument, and is kept locally for the owner only", async (t) => {
  const machine = fakeMachine(t);
  assert.equal(await areStored(["LIZARD_API_KEY"]), false);
  await store({ LIZARD_API_KEY: "liz_segredo" });

  assert.deepEqual(JSON.parse(readFileSync(join(machine.home, "received"), "utf8")), {
    args: ["secret", "set", "LIZARD_API_KEY", "--env", "release", "--repo", "Sanmoo/shopfloor"],
    stdin: "liz_segredo",
  });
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
  fakeMachine(t, ["LIZARD_API_KEY"]);
  assert.equal(await areStored(["LIZARD_API_KEY"]), false);
});

await test("when GitHub refuses a replacement, the old copy stays and the secret stops counting as stored", async (t) => {
  const machine = fakeMachine(t);
  await store({ LIZARD_API_KEY: "velha" });
  const broken = join(machine.home, "broken");
  writeFileSync(broken, "");
  await assert.rejects(store({ LIZARD_API_KEY: "nova" }), /gh secret set.*HTTP 500/s);
  assert.equal(readFileSync(join(machine.copies, "LIZARD_API_KEY"), "utf8"), "velha");
  rmSync(broken);
  assert.equal(await areStored(["LIZARD_API_KEY"]), false);
});
