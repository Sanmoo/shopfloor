import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import type { Check, Outcome } from "./check.ts";
import { tests } from "./checks/tests.ts";
import { types } from "./checks/types.ts";
import { exampleRepository } from "./example-repository.ts";
import { fakeClock } from "./fake-clock.ts";
import { formatReport } from "./report.ts";
import { validate } from "./validate.ts";

const caches = ["src/assembly/tsconfig.tsbuildinfo", "src/resources/tsconfig.tsbuildinfo"];

type FakeRun = (clock: ReturnType<typeof fakeClock>) => Promise<Outcome>;

const inExample = (pattern: string) =>
  globSync(pattern, { cwd: join(import.meta.dirname, "example") });
const allCaches = inExample("src/*/tsconfig.json").map((file) =>
  file.replace(/json$/, "tsbuildinfo"),
);
/** The full validation fails when it misses one. */
const allTests = inExample("**/*.{test.ts,feature}");

/** An internal change, with the jobs of the real types check and their real caches, but another `run`. */
async function validateInternal(
  preparedCaches: readonly string[],
  run: FakeRun,
  mode: "ci" | "full" = "ci",
) {
  const example = exampleRepository();
  example.change("src/resources/adapters/slot-store.ts");
  for (const file of preparedCaches) writeFileSync(join(example.root, file), "");
  const clock = fakeClock();
  const check: Check = {
    name: "tipos",
    full: true,
    jobs: (context) => types.jobs(context).map((job) => ({ ...job, run: () => run(clock) })),
  };
  const options = { mode, base: "origin/main", root: example.root } as const;
  return await validate({ ...options, checks: [check], clock });
}

const verdictOf = (report: string) => report.split("\n")[0];
const section = (report: string, title: string) =>
  report.split(`## ${title}\n\n`)[1]?.split("\n\n")[0]?.split("\n") ?? [];

for (const { situation, milliseconds, prepared, verdict, warnings } of [
  { situation: "10 s", milliseconds: 10_000, prepared: caches, verdict: "verde", warnings: [] },
  {
    situation: "12 s, above the target",
    milliseconds: 12_000,
    prepared: caches,
    verdict: "verde",
    warnings: ["- acima da meta: 12,0 s, e a meta é 10,0 s"],
  },
  {
    situation: "180 s, the ceiling",
    milliseconds: 180_000,
    prepared: caches,
    verdict: "verde",
    warnings: ["- acima da meta: 180,0 s, e a meta é 10,0 s"],
  },
  {
    situation: "300 s, with only a part of the cache",
    milliseconds: 300_000,
    prepared: caches.slice(1),
    verdict: "verde",
    warnings: [],
  },
]) {
  await test(`an internal change is approved: ${situation}`, async () => {
    const validation = await validateInternal(prepared, async (clock) => {
      clock.advance(milliseconds);
      return { failures: [] };
    });
    const report = formatReport(validation);
    assert.deepEqual(validation.failures, []);
    assert.equal(verdictOf(report), `# test:ci: ${verdict}`);
    assert.deepEqual(section(report, "Avisos"), warnings);
  });
}

for (const { milliseconds, prepared, ceiling } of [
  { milliseconds: 181_000, prepared: caches, ceiling: 180 },
  { milliseconds: 301_000, prepared: caches.slice(1), ceiling: 300 },
]) {
  await test(`above the ceiling of ${ceiling} s, it stops and says what did not end`, async () => {
    let count = 0;
    const validation = await validateInternal(prepared, async (clock) => {
      count += 1;
      if (count === 1) return { failures: [{ where: "first", reason: "bad" }] };
      clock.advance(milliseconds);
      return await new Promise(() => {});
    });
    assert.deepEqual(validation.failures, [
      { where: "first", reason: "bad" },
      {
        where: "incompleta",
        reason: `a execução passou do teto de ${ceiling} s e parou. Não terminou: tipos: src/resources`,
      },
    ]);
    assert.equal(verdictOf(formatReport(validation)), "# test:ci: incompleta");
  });
}

for (const { situation, prepared, ceiling } of [
  { situation: "warm", prepared: allCaches, ceiling: 600 },
  { situation: "cold", prepared: allCaches.slice(1), ceiling: 900 },
]) {
  await test(`the full validation has its own ceiling: ${situation}`, async () => {
    const atTheCeiling = await validateInternal(
      prepared,
      async (clock) => {
        clock.advance(ceiling * 1000);
        return { failures: [], judgedFiles: allTests };
      },
      "full",
    );
    assert.equal(verdictOf(formatReport(atTheCeiling)), "# test:full: verde");
    assert.deepEqual(section(formatReport(atTheCeiling), "Avisos"), []);

    let count = 0;
    const above = await validateInternal(
      prepared,
      async (clock) => {
        count += 1;
        if (count < allCaches.length) return { failures: [] };
        // The others leave their results before.
        await setTimeout();
        clock.advance(ceiling * 1000 + 1);
        return await new Promise(() => {});
      },
      "full",
    );
    assert.equal(verdictOf(formatReport(above)), "# test:full: incompleta");
    assert.deepEqual(above.failures, [
      {
        where: "incompleta",
        reason: `a execução passou do teto de ${ceiling} s e parou. Não terminou: tipos: src/steering`,
      },
    ]);
  });
}

await test("the full validation leaves out the check that says so", async () => {
  const { root } = exampleRepository();
  const job = { name: "a", run: async () => ({ failures: [] }) };
  const checks = [true, false].map((full) => ({ name: `full: ${full}`, full, jobs: () => [job] }));
  const ran = async (mode: "ci" | "full") => {
    const options = { mode, base: "origin/main", root, checks, clock: fakeClock() } as const;
    return (await validate(options)).results.map(({ check }) => check);
  };
  assert.deepEqual(await ran("ci"), ["full: true", "full: false"]);
  assert.deepEqual(await ran("full"), ["full: true"]);
});

await test("the ceiling kills a program in a synchronous loop, and what it started", async () => {
  let started: readonly string[] = [];
  const script = `
    const { spawn } = require("node:child_process");
    const { writeFileSync } = require("node:fs");
    // It ends by itself: nothing can clean up after a SIGKILL of the whole validation.
    const loop = "for (const end = Date.now() + 60_000; Date.now() < end; );";
    const child = spawn(process.execPath, ["-e", loop], { detached: true });
    writeFileSync("pids", process.pid + " " + child.pid);
    eval(loop);`;
  const example = exampleRepository();
  example.change("src/cli/command.ts");
  const file = join(example.root, "pids");
  const clock = fakeClock();
  const loop: Check = {
    name: "loop",
    full: false,
    jobs: ({ programs, root }) => [
      {
        name: "loop",
        async run() {
          const ended = programs.run(process.execPath, ["-e", script], { cwd: root });
          while (!existsSync(file) || readFileSync(file, "utf8") === "") await setTimeout(10);
          started = readFileSync(file, "utf8").split(" ");
          clock.advance(181_000);
          await ended;
          return { failures: [] };
        },
      },
    ],
  };
  const options = { mode: "ci", base: "origin/main", root: example.root } as const;
  const { unfinished } = await validate({ ...options, checks: [loop], clock });
  assert.deepEqual(unfinished, ["loop"]);
  assert.equal(started.length, 2);
  // A killed process stays as a zombie until its new parent collects it.
  const isRunning = (pid: string) =>
    existsSync(`/proc/${pid}`) && !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  while (started.some(isRunning)) await setTimeout(10);
});

await test("a job that breaks fails, and does not stop the others", async () => {
  let count = 0;
  const { failures, results } = await validateInternal(caches, async () => {
    count += 1;
    if (count === 1) throw new Error("boom");
    return { failures: [] };
  });
  assert.equal(results.length, 2);
  assert.deepEqual(failures, [
    { where: "tipos: src/assembly", reason: "não deixou resultado: Error: boom" },
  ]);
});

await test("the report has everything, in order, with the failures at the end", async () => {
  const example = exampleRepository();
  example.change("src/resources/api/slots.ts");
  const clock = fakeClock();
  const fake: Check = {
    name: "falsa",
    full: false,
    jobs: () => [
      {
        name: "falsa: a",
        run: async () => {
          clock.advance(31_250);
          return {
            failures: [{ where: "a", reason: "one\ntwo" }],
            notes: {
              Dispensados: ["d"],
              "Não rodou": ["b: não rodou: falta bubblewrap"],
              Avisos: ["w"],
            },
            mainScenarios: [
              { file: "x.feature", name: "X", milliseconds: 1500 },
              { file: "y.feature", name: "Y", milliseconds: 250 },
            ],
          };
        },
      },
    ],
  };
  const root = example.root;
  assert.equal(
    formatReport(await validate({ mode: "ci", base: "origin/main", root, checks: [fake], clock })),
    `# test:ci: reprovada

- Base: origin/main
- Classe: contrato, por src/resources/api/slots.ts

## Partes alcançadas

- resources, por src/resources/api/slots.ts: todos os testes, com cobertura
- retrospective, por src/resources/api/slots.ts: só tipos e linter
- steering, por src/resources/api/slots.ts: só tipos e linter
- assembly, por src/resources/api/slots.ts: cenários principais

## Verificações

- falsa: 1

## Cenários principais

- X (x.feature)
- Y (y.feature)
- soma do tempo: 1,8 s

## Dispensados

- d

## Não rodou

- b: não rodou: falta bubblewrap

## Integral

- só na integral: src/execution/test/full/many-attempts.test.ts

## Tempo

- tempo: 31,3 s
- meta a quente: 30,0 s
- teto: 180,0 s
- cache: quente
- CPUs: ${availableParallelism()}
- maiores custos: falsa: a (31,3 s)

## Avisos

- acima da meta: 31,3 s, e a meta é 30,0 s
- w

## Falhas

- **a**: one
  two`,
  );
});

await test("a guide runs only the test that reads it, and a part without tests says so", async () => {
  const example = exampleRepository({ "src/dashboard/tsconfig.json": '{ "include": ["."] }' });
  const run = async () => {
    const options = { mode: "ci", base: "origin/main", root: example.root } as const;
    return await validate({ ...options, checks: [tests], clock: fakeClock() });
  };
  example.change("docs/guides/installation.md");
  const guide = await run();
  assert.deepEqual(section(formatReport(guide), "Partes alcançadas"), [
    "- assembly, por docs/guides/installation.md: src/assembly/test/installation-guide.test.ts",
  ]);
  assert.deepEqual(
    guide.results.flatMap(({ job, outcome }) => [job, outcome.failures]),
    ["testes: src/assembly", []],
  );
  example.change("src/dashboard/page.ts");
  assert.deepEqual(section(formatReport(await run()), "Partes alcançadas"), [
    "- dashboard, por src/dashboard/page.ts: sem testes",
    "- assembly, por src/dashboard/page.ts: src/assembly/test/installation-guide.test.ts",
  ]);
});
