import assert from "node:assert/strict";
import { test } from "node:test";
import { temporaryRepository } from "../temporary-repository.ts";
import { repeatedCode } from "./duplication.ts";

async function outcomeOf(files: Readonly<Record<string, string>>) {
  const { failures, notes } = await repeatedCode(temporaryRepository(files).root);
  return { failures: failures.map(({ where, reason }) => `${where}: ${reason}`), notes };
}

/** Eight lines, with more than 50 tokens. */
const fragment = (name: string) => `export function ${name}(input: readonly number[]): number {
  const first = (input[0] ?? 0) * 3 + input.length;
  const second = (input[1] ?? 0) * 5 - input.length;
  const third = (input[2] ?? 0) * 7 + first - second;
  const fourth = (input[3] ?? 0) * 11 + second - third;
  console.log(first, second, third, fourth, input.length);
  return first + second + third + fourth;
}
`;
/** Lines that nothing repeats, and that take part in the total. */
const padding = (lines: number) =>
  Array.from({ length: lines }, (_, index) => `// ${"x".repeat(index)}\n`).join("");
/** Both files begin with the same seven lines after the first, up to the end of the function. */
const twoCopies = (total: number) => ({
  "packages/cli/src/a.ts": fragment("a"),
  "packages/cli/src/b.ts": `${fragment("b")}${padding(total - 16)}`,
});

await test("a part with 4% of repeated lines fails, and one with 3% passes", async () => {
  const { failures } = await outcomeOf(twoCopies(200));
  assert.equal(failures.length, 1);
  assert.match(
    failures[0] ?? "",
    /^packages\/cli: 4,0% das linhas são repetidas, e o limite é 3%\npackages\/cli\/src\/a\.ts:1-8 e packages\/cli\/src\/b\.ts:1-8$/,
  );
  assert.deepEqual((await outcomeOf(twoCopies(267))).failures, []);
});

await test("tests and cases of contract may repeat", async () => {
  const { failures } = await outcomeOf({
    "packages/cli/test/a.ts": fragment("a"),
    "packages/cli/test/b.ts": fragment("b"),
    "packages/cli/api-test/a.ts": fragment("a"),
    "packages/cli/api-test/b.ts": fragment("b"),
  });
  assert.deepEqual(failures, []);
});

await test("the same fragment in two parts only informs", async () => {
  const outcome = await outcomeOf({
    "packages/cli/src/a.ts": fragment("a"),
    "packages/queries/src/b.ts": fragment("b"),
  });
  assert.deepEqual(outcome, {
    failures: [],
    notes: ["packages/cli/src/a.ts:1-8 e packages/queries/src/b.ts:1-8"],
  });
  assert.deepEqual(await outcomeOf({}), { failures: [], notes: [] });
});
