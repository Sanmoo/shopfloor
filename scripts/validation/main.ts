import { setTimeout } from "node:timers/promises";
import { format, parseArgs } from "node:util";
import { checks } from "./checks.ts";
import { formatMutation, mutate } from "./mutation.ts";
import { formatReport } from "./report.ts";
import type { Clock } from "./times.ts";
import { validate } from "./validate.ts";

// It counts from the start of this process, and not from here.
const clock: Clock = {
  elapsed: () => performance.now(),
  async past(limit, signal) {
    // Node may wake up a little before.
    while (performance.now() <= limit) {
      await setTimeout(limit - performance.now() + 1, undefined, { signal });
    }
  },
};

async function main([mode, ...args]: readonly string[]): Promise<boolean> {
  if (mode === "mutation") return await mutation(args);
  if (mode !== "fast" && mode !== "ci" && mode !== "full")
    throw new Error(`comando desconhecido: ${mode}`);
  const { values } = parseArgs({
    args,
    // The quick cycle always compares with the default base, and the full validation with none.
    options: mode === "ci" ? { base: { type: "string" } } : {},
  });
  const base = typeof values.base === "string" ? values.base : "origin/main";
  const validation = await validate({ mode, base, root: process.cwd(), checks, clock });
  console.log(formatReport(validation));
  return validation.failures.length === 0;
}

async function mutation(args: readonly string[]): Promise<boolean> {
  const { values } = parseArgs({
    args,
    options: { base: { type: "string", default: "origin/main" }, part: { type: "string" } },
  });
  const result = await mutate({ ...values, root: process.cwd(), clock });
  console.log(formatMutation(result));
  return result.failures.length === 0;
}

let approved = false;
try {
  approved = await main(process.argv.slice(2));
} catch (error) {
  console.log(`## Falhas\n\n- a validação não rodou: ${format("%s", error)}`);
}
// Not only the exit code: what the ceiling interrupted could hold the process.
process.exit(approved ? 0 : 1);
