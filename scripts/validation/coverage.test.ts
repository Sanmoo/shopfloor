import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { join } from "node:path";
import { temporaryRepository } from "./temporary-repository.ts";
import { testPackage } from "./test-package.ts";

type Case = {
  readonly name: string;
  readonly source: string;
  /** What the only test of the part does with the source, as `m`. Absent: no test loads it. */
  readonly test?: string;
  readonly failures?: readonly string[];
  readonly excused?: readonly string[];
};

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

const fileOf = (index: number) => `src/case-${index}.ts`;

await describe("coverage of one part", async () => {
  // One run for every case, each with its own file: a run costs a repository and a process.
  const calls = cases.flatMap(({ test: call }, index) =>
    call ? [`{ const m = await import("../src/case-${index}.ts"); ${call}; }`] : [],
  );
  const { root } = temporaryRepository({
    ...Object.fromEntries(
      cases.map(({ source }, index) => [`packages/cli/${fileOf(index)}`, source]),
    ),
    "packages/cli/test/cases.test.ts": `import { test } from "node:test";
await test("calls", async () => {
${calls.join("\n")}
});
`,
  });
  const { failures: found, notes } = await testPackage(join(root, "packages/cli"));
  const lines = found.map(({ where, reason }) => `${where}: ${reason}`);
  for (const [index, { name, failures = [], excused = [] }] of cases.entries()) {
    await test(name, () => {
      const own = (all: readonly string[]) =>
        all
          .filter((line) => line.startsWith(`${fileOf(index)}:`))
          .map((line) => line.slice(fileOf(index).length + (failures[0]?.startsWith(":") ? 0 : 1)));
      assert.deepEqual(own(lines), failures);
      assert.deepEqual(own(notes), excused);
    });
  }
  await test("nothing else is accused", () => {
    const others = lines.filter((line) => !line.startsWith("src/case-"));
    assert.deepEqual(others, []);
  });
});
