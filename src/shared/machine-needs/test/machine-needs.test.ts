import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { missingPieces, needs } from "../index.ts";
import { machineNeeds, run } from "../machine.ts";

const answers = {
  "user-namespaces": ["unshare --user --map-auto --map-root-user true", ""],
  bubblewrap: ["bwrap --unshare-user --unshare-pid --ro-bind / / true", ""],
} as const;

/** A machine that only answers to the given commands, letter by letter. */
function machine(...commands: readonly (readonly [string, string])[]) {
  const outputs = new Map(commands);
  return machineNeeds((program, args) => outputs.get([program, ...args].join(" ")) ?? null);
}

await test("each probe finds its own piece, and only it", () => {
  const all = ["user-namespaces", "bubblewrap"] as const;
  for (const piece of all) {
    const { needs, missingPieces } = machine(answers[piece]);
    assert.deepEqual(needs(piece), {});
    assert.deepEqual(
      missingPieces(),
      all.filter((other) => other !== piece),
    );
  }
});

await test("the skip names only the pieces that are missing", () => {
  assert.deepEqual(machine().needs("bubblewrap", "user-namespaces"), {
    skip: "missing: bubblewrap, user-namespaces",
  });
  assert.deepEqual(machine(answers.bubblewrap).needs("bubblewrap", "user-namespaces"), {
    skip: "missing: user-namespaces",
  });
});

await test("a program that is absent or fails gives no output, and does not throw", () => {
  assert.equal(run("/nonexistent/program", []), null);
  assert.equal(run(process.execPath, ["--eval", "process.exit(1)"]), null);
  assert.equal(run(process.execPath, ["--version"]), `${process.version}\n`);
});

await test("on the real machine, both functions say what a direct probe says", () => {
  const output = (program: string, ...args: readonly string[]) => {
    const { status, stdout } = spawnSync(program, args, { encoding: "utf8" });
    return status === 0 ? stdout : null;
  };
  const found = {
    "user-namespaces": output("unshare", "--user", "--map-auto", "--map-root-user", "true") === "",
    bubblewrap:
      output("bwrap", "--unshare-user", "--unshare-pid", "--ro-bind", "/", "/", "true") === "",
  };
  const missing = Object.entries(found).flatMap(([piece, isThere]) => (isThere ? [] : piece));
  assert.deepEqual(missingPieces(), missing);
  assert.deepEqual(
    needs("user-namespaces", "bubblewrap"),
    missing.length === 0 ? {} : { skip: `missing: ${missing.join(", ")}` },
  );
});
