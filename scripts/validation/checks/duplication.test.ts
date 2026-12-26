import assert from "node:assert/strict";
import { test } from "node:test";
import { exampleRepository } from "../example-repository.ts";
import { fakeClock } from "../fake-clock.ts";
import { validate } from "../validate.ts";
import { duplication } from "./duplication.ts";

async function outcomeOf(files: Readonly<Record<string, string>>) {
  const example = exampleRepository();
  for (const [file, text] of Object.entries(files)) example.write(file, text);
  const options = { mode: "ci", base: "origin/main", root: example.root } as const;
  const { failures, results } = await validate({
    ...options,
    checks: [duplication],
    clock: fakeClock(),
  });
  return {
    failures: failures.map(({ where, reason }) => `${where}: ${reason}`),
    jobs: results.map(({ job }) => job).toSorted(),
    between: results.flatMap(({ outcome }) => outcome.notes?.["Duplicação entre partes"] ?? []),
  };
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
/** What the example tree already has in the part. */
const commandLines = 3;

/** Both files begin with the same seven lines after the first, up to the end of the function. */
const twoCopies = (total: number) => ({
  "src/cli/a.ts": fragment("a"),
  "src/cli/b.ts": `${fragment("b")}${padding(total - commandLines - 16)}`,
});

await test("a part with 4% of repeated lines fails, and one with 3% passes", async () => {
  const { failures } = await outcomeOf(twoCopies(200));
  assert.equal(failures.length, 1);
  assert.match(
    failures[0] ?? "",
    /^duplicação: src\/cli: 4,0% das linhas são repetidas, e o limite é 3%\nsrc\/cli\/a\.ts:1-8 e src\/cli\/b\.ts:1-8$/,
  );
  assert.deepEqual((await outcomeOf(twoCopies(267))).failures, []);
});

await test("tests and cases of contract may repeat", async () => {
  const { failures } = await outcomeOf({
    "src/cli/test/a.ts": fragment("a"),
    "src/cli/test/b.ts": fragment("b"),
    "src/cli/api-test/a.ts": fragment("a"),
    "src/cli/api-test/b.ts": fragment("b"),
  });
  assert.deepEqual(failures, []);
});

await test("the same fragment in two parts only appears in the report", async () => {
  const { failures, jobs, between } = await outcomeOf({ "src/cli/a.ts": fragment("a") });
  assert.deepEqual([failures, between], [[], []]);
  assert.deepEqual(jobs, [
    "duplicação entre partes",
    "duplicação: src/assembly",
    "duplicação: src/cli",
  ]);
  const example = await outcomeOf({
    "src/cli/a.ts": fragment("a"),
    "src/queries/b.ts": fragment("b"),
  });
  assert.deepEqual(example.failures, []);
  assert.deepEqual(example.between, ["src/cli/a.ts:1-8 e src/queries/b.ts:1-8"]);
});
