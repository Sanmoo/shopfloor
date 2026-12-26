import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { exampleRepository } from "../example-repository.ts";
import { fakeClock } from "../fake-clock.ts";
import { validate } from "../validate.ts";
import { tests } from "./tests.ts";

type Case = {
  readonly name: string;
  readonly source: string;
  /** What the only test of the part does with the source, as `m`. Absent: no test loads it. */
  readonly test?: string;
  readonly failures?: readonly string[];
  readonly excused?: readonly string[];
};

/** The real tests check, in a copy of the example tree with these files besides its own. */
async function outcomeOf(files: Readonly<Record<string, string>>) {
  const example = exampleRepository();
  for (const [file, text] of Object.entries(files)) example.write(file, text);
  const options = { mode: "ci", base: "origin/main", root: example.root } as const;
  const { failures, results } = await validate({
    ...options,
    checks: [tests],
    clock: fakeClock(),
  });
  const notes = (section: "Dispensados" | "Avisos") =>
    results.flatMap(({ outcome }) => outcome.notes?.[section] ?? []);
  return {
    failures: failures.map(({ where, reason }) => `${where}: ${reason}`),
    excused: notes("Dispensados"),
    warnings: notes("Avisos"),
  };
}

const unused = "a exceção de cobertura não cobre nada descoberto";
const overFunction = "a exceção de cobertura está sobre uma função, um método ou uma classe";
const noReason = "a exceção de cobertura não tem motivo: escreva `// uncovered -- <motivo>`";

const cases: readonly Case[] = [
  {
    name: "a line",
    source: `export function f(a: boolean): number {
  if (a) return 1;
  return 2;
}
`,
    test: "m.f(true)",
    failures: ["3: sem cobertura: `return 2;`"],
  },
  {
    name: "a branch, inside a line that ran",
    source: `export const f = (a?: number): number => a ?? 5;\n`,
    test: "m.f(1)",
    failures: ["1: sem cobertura: `?? 5`"],
  },
  {
    name: "an empty branch",
    source: `export const f = (a: boolean) => {
  if (a) {
    // Nothing to do.
  }
};
`,
    test: "m.f(false)",
    failures: ["2-4: sem cobertura: `{`"],
  },
  {
    name: "a function",
    source: `export const f = () => 1;
export function g(): number {
  return 2;
}
`,
    test: "m.f()",
    failures: ["2-4: sem cobertura: `function g(): number {`"],
  },
  {
    name: "a file that no test loads",
    source: `export const f = 1;\n`,
    failures: [": nenhum teste da parte o carrega"],
  },
  {
    name: "a file with only types",
    source: `// A comment.
import type { Stats } from "node:fs";

/** Another. */
export type Text = string | Stats;
export interface Shape {
  readonly a: Text;
}
`,
  },
  {
    name: "what is only the end of a block is not code without coverage",
    source: `export function f(a: "é𝒳" | "b"): number {
  switch (a) {
    case "b":
      return 1;
    case "é𝒳": {
      return 2;
    }
  }
  // The end.
}
`,
    test: `m.f("b"), m.f("é𝒳")`,
  },
  {
    name: "an exception over an instruction, with its lines of greater indentation",
    source: `export function f(a: readonly number[]): number {
  if (a.length > 0) return 1;
  // uncovered -- the list always has something
  return a
    .map((value) => value)

    .length;
}
`,
    test: "m.f([1])",
    excused: ["3: sem cobertura: the list always has something"],
  },
  {
    name: "an exception reaches only its instruction",
    source: `export function f(a: boolean): number {
  if (a) return 1;
  // uncovered -- never
  console.log("one");
  return 2;
}
`,
    test: "m.f(true)",
    failures: ["5: sem cobertura: `return 2;`"],
    excused: ["3: sem cobertura: never"],
  },
  {
    name: "an exception over a condition in many lines",
    source: `export function f(a: boolean, b: boolean): number {
  // uncovered -- the schema refuses it
  if (
    a &&
    b
  ) {
    throw new Error("x");
  }
  return 1;
}
`,
    test: "m.f(false, true)",
    excused: ["2: sem cobertura: the schema refuses it"],
  },
  {
    name: "an exception in an else",
    source: `export function f(a: boolean): number {
  if (a) {
    return 1;
  } else {
    // uncovered -- never
    console.log("x");
    return 2;
  }
}
`,
    test: "m.f(true)",
    excused: ["5: sem cobertura: never"],
  },
  {
    name: "an exception in a catch",
    source: `export function f(): number {
  try {
    return 1;
  } catch (error) {
    // uncovered -- the disk never fails here
    console.log(error);
    return 2;
  }
}
`,
    test: "m.f()",
    excused: ["5: sem cobertura: the disk never fails here"],
  },
  {
    name: "an exception in the block of a condition does not reach the condition",
    source: `export function f(a: number | null, b: number): number {
  if ((a ?? b) > 5) {
    // uncovered -- never
    console.log("x");
    return 2;
  }
  return 1;
}
`,
    test: "m.f(1, 1)",
    failures: ["2: sem cobertura: `?? b`"],
    excused: ["3: sem cobertura: never"],
  },
  {
    name: "an exception in the block of a condition in many lines",
    source: `export function f(a: boolean, b: boolean): number {
  if (
    a ||
    b
  ) {
    // uncovered -- never
    return 2;
  }
  return 1;
}
`,
    test: "m.f(false, false)",
    excused: ["6: sem cobertura: never"],
  },
  {
    name: "an exception does not reach the else of its if",
    source: `export function f(a: boolean): number {
  // uncovered -- never
  if (a) {
    return 1;
  } else {
    return 2;
  }
}
`,
    test: "m.f(true)",
    failures: ["6-7: sem cobertura: `return 2;`"],
    excused: ["2: sem cobertura: never"],
  },
  {
    name: "an exception without a reason",
    source: `export function f(a: boolean): number {
  if (a) return 1;
  // uncovered
  return 2;
}
`,
    test: "m.f(true)",
    failures: [`3: ${noReason}`, "4: sem cobertura: `return 2;`"],
  },
  {
    name: "an exception that is not needed",
    source: `export function f(): number {
  // uncovered -- never
  return 2;
}
`,
    test: "m.f()",
    failures: [`2: ${unused}`],
  },
  {
    name: "an exception over a function",
    source: `export const f = () => 1;
// uncovered -- never
export function g(): number {
  return 2;
}
`,
    test: "m.f()",
    failures: [`2: ${overFunction}`, "3-5: sem cobertura: `function g(): number {`"],
  },
  {
    name: "an exception over a function that ran, for something inside it",
    source: `// uncovered -- never
export const f = (
  a: boolean,
): number => {
  if (a) return 1;
  return 2;
};
`,
    test: "m.f(true)",
    failures: [`1: ${overFunction}`, "6: sem cobertura: `return 2;`"],
  },
  {
    name: "an exception over a method, and over a class",
    source: `// uncovered -- never
export class K {
  // uncovered -- never
  method(): number {
    return 1;
  }
}
`,
    test: "new m.K()",
    failures: [
      `1: ${overFunction}`,
      `3: ${overFunction}`,
      "4-6: sem cobertura: `method(): number {`",
    ],
  },
];

const fileOf = (index: number) => `src/cli/case-${index}.ts`;

await describe("coverage of one part", async () => {
  // One run for every case, each with its own file: a run costs a repository and a process.
  const calls = cases.flatMap(({ test: call }, index) =>
    call ? [`{ const m = await import("../case-${index}.ts"); ${call}; }`] : [],
  );
  const outcome = await outcomeOf({
    ...Object.fromEntries(cases.map(({ source }, index) => [fileOf(index), source])),
    "src/cli/test/cases.test.ts": `import { test } from "node:test";
await test("calls", async () => {
${calls.join("\n")}
});
`,
  });
  for (const [index, { name, failures = [], excused = [] }] of cases.entries()) {
    await test(name, () => {
      const own = (lines: readonly string[]) =>
        lines
          .filter((line) => line.startsWith(`${fileOf(index)}:`))
          .map((line) => line.slice(fileOf(index).length + (failures[0]?.startsWith(":") ? 0 : 1)));
      assert.deepEqual(own(outcome.failures), failures);
      assert.deepEqual(own(outcome.excused), excused);
    });
  }
  await test("nothing else is accused", () => {
    const others = outcome.failures.filter((line) => !line.startsWith("src/cli/case-"));
    assert.deepEqual(others, []);
  });
});

await test("with a test that lacks a piece of the machine, the lack is only told", async () => {
  const { failures, warnings } = await outcomeOf({
    "src/cli/probe.ts": "export const probe = () => 1;\n",
    "src/cli/test/probe.test.ts": `import { test } from "node:test";
import "../probe.ts";
await test("needs", { skip: "missing: bubblewrap" }, () => {});
`,
  });
  assert.deepEqual(failures, []);
  assert.deepEqual(warnings, [
    "src/cli/probe.ts:1: sem cobertura: `() => 1`. Não reprova: falta bubblewrap",
  ]);
});

await test("only the tests of the part count, and not its `test/full/`", async () => {
  const { failures } = await outcomeOf({
    "src/cli/used.ts": "export const used = 1;\n",
    "src/cli/test/full/used.test.ts": `import { test } from "node:test";
import "../../used.ts";
await test("passes", () => {});
`,
  });
  assert.deepEqual(failures, ["src/cli/used.ts: nenhum teste da parte o carrega"]);
});

await test("contracts, tests, the assembly and the test mechanisms have no coverage", async () => {
  const code = "export const unused = () => 1;\n";
  const { failures } = await outcomeOf({
    "src/cli/api/a.ts": code,
    "src/cli/api-test/a.ts": code,
    "src/cli/test/support.ts": code,
    "src/assembly/unused.ts": code,
    "src/shared/machine-needs/index.ts": code,
    "src/shared/sqlite/test/support.ts": code,
    "src/shared/sqlite/unused.ts": code,
  });
  assert.deepEqual(failures, ["src/shared/sqlite/unused.ts: nenhum teste da parte o carrega"]);
});
