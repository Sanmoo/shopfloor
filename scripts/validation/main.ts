import { join } from "node:path";
import { format, parseArgs } from "node:util";
import { ancestorOf, changedFiles } from "./repository.ts";
import { runWithin } from "./run-within.ts";

/** In seconds, from the start to the end of the command. Only a decision of a person changes them. */
const limits = { ci: 300, full: 900, mutation: 600 };

const ofPackages = ["types", "test", "violations"];
const ofRepository = ["formatting", "linter", "architecture", "links", "duplication"];

const root = process.cwd();

async function main([mode, ...args]: readonly string[]): Promise<number> {
  if (mode === "ci") {
    const options = { base: { type: "string", default: "origin/main" } } as const;
    const { base } = parseArgs({ args, options }).values;
    const ancestor = ancestorOf(base, root);
    // Turborepo would run nothing, and approve.
    if (changedFiles(ancestor, root).length === 0) {
      throw new Error(
        `não há nenhuma diferença para ${base}, e nada seria validado. Para validar tudo: npm run test:full`,
      );
    }
    const tasks = [...ofPackages, "test:main", ...ofRepository, "commit-messages"];
    return await turbo(limits.ci, [...tasks, "--affected"], { TURBO_SCM_BASE: ancestor });
  }
  if (mode === "full") {
    // It has no option. Any one is a mistake, and throws.
    parseArgs({ args });
    return await turbo(limits.full, [...ofPackages, ...ofRepository, "--force"], {});
  }
  if (mode !== "mutation") throw new Error(`comando desconhecido: ${mode}`);
  const mutation = [join(import.meta.dirname, "mutation.ts"), ...args];
  const options = { cwd: root, env: process.env };
  return await runWithin(limits.mutation, process.execPath, mutation, options);
}

function turbo(seconds: number, args: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  // Forgotten in a terminal, an option of Turborepo would change what runs.
  const own = Object.entries(process.env).filter(([name]) => !name.startsWith("TURBO_"));
  const output = ["--ui=stream", "--log-order=grouped", "--output-logs=errors-only"];
  return runWithin(
    seconds,
    join(root, "node_modules/.bin/turbo"),
    ["run", ...args, "--continue", ...output],
    { cwd: root, env: { ...Object.fromEntries(own), TURBO_TELEMETRY_DISABLED: "1", ...env } },
  );
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.log(`a validação não rodou: ${format("%s", error)}`);
  process.exitCode = 1;
}
