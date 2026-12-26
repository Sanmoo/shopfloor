import { existsSync } from "node:fs";
import { join } from "node:path";
import { repositoryFiles } from "./changed-files.ts";
import { isRepositoryCode, type Check, type Context, type Job, type Outcome } from "./check.ts";
import type { Failure } from "./judge.ts";
import { onePerCpu } from "./pool.ts";
import { createPrograms } from "./programs.ts";
import { narrowToChangedParts, selectEverything, selectParts, type Selection } from "./select.ts";
import { limitsOf, type Clock, type Limits } from "./times.ts";

export type JobResult = {
  readonly check: string;
  readonly job: string;
  readonly milliseconds: number;
  readonly outcome: Outcome;
};

/** Everything that the report says. */
export type Validation = {
  readonly context: Context;
  readonly results: readonly JobResult[];
  /** The jobs that the ceiling did not let end. */
  readonly unfinished: readonly string[];
  readonly milliseconds: number;
  readonly limits: Limits;
  readonly cache: "warm" | "cold";
  /** Empty: approved. */
  readonly failures: readonly Failure[];
};

export type Options = Pick<Context, "mode" | "base" | "root"> & {
  readonly checks: readonly Check[];
  readonly clock: Clock;
};

export async function validate({ checks, clock, ...options }: Options): Promise<Validation> {
  const { mode, base, root } = options;
  const selection = select(options);
  // Its end kills what is still running.
  using programs = createPrograms();
  const context: Context = {
    mode,
    base,
    root,
    files: repositoryFiles(root),
    selection,
    programs,
  };
  const jobs = checks
    .filter(({ full }) => mode !== "full" || full)
    .flatMap((check) => check.jobs(context).map((job) => ({ check: check.name, job })));
  const isCold = jobs.some(({ job }) => job.cache && !existsSync(join(root, job.cache)));
  const cache = isCold ? "cold" : "warm";
  const limits = limitsOf(context, cache);

  const results: JobResult[] = [];
  const all = onePerCpu(jobs, async ({ check, job }) => {
    const start = clock.elapsed();
    const outcome = await outcomeOf(job);
    results.push({ check, job: job.name, milliseconds: clock.elapsed() - start, outcome });
  });
  const over = new AbortController();
  await Promise.race([all, clock.past(limits.ceiling, over.signal)]);
  over.abort();

  const milliseconds = clock.elapsed();
  const ended = new Set(results.map(({ job }) => job));
  const unfinished = jobs.map(({ job }) => job.name).filter((name) => !ended.has(name));
  const failures = results.flatMap(({ outcome }) => outcome.failures);
  if (milliseconds > limits.ceiling) failures.push(ceilingFailure(limits.ceiling, unfinished));
  else if (mode === "full") failures.push(...forgottenFiles(context, results));
  // A copy: what the end kills may still leave a result.
  return {
    context,
    results: [...results],
    unfinished,
    milliseconds,
    limits,
    cache,
    failures,
  };
}

export function ceilingFailure(ceiling: number, unfinished: readonly string[]): Failure {
  const left = unfinished.length > 0 ? `. Não terminou: ${unfinished.join("; ")}` : "";
  return {
    where: "incompleta",
    reason: `a execução passou do teto de ${ceiling / 1000} s e parou${left}`,
  };
}

/** The tests that Git knows and that no check took: outside every part, for example. */
function forgottenFiles({ files }: Context, results: readonly JobResult[]): readonly Failure[] {
  const judged = new Set(results.flatMap(({ outcome }) => outcome.judgedFiles ?? []));
  return files
    .filter((file) => /\.(test\.ts|feature)$/.test(file) && isRepositoryCode(file))
    .filter((file) => !judged.has(file))
    .map((file) => ({ where: file, reason: "devia rodar e não deixou resultado" }));
}

function select({ mode, base, root }: Pick<Context, "mode" | "base" | "root">): Selection {
  if (mode === "full") return selectEverything(root);
  const selection = selectParts(base, root);
  if (mode === "ci") return selection;
  const reason = selection.everything?.reason;
  if (reason === "base not found" || reason === "no common history") {
    throw new Error(`o test:fast precisa da base: ${everythingReasons[reason]} (${base})`);
  }
  return narrowToChangedParts(selection, root);
}

export const everythingReasons = {
  "base not found": "a base não existe neste repositório",
  "no common history": "não há história comum com a base",
  "no difference": "não há diferença para a base",
  "full validation": "a validação integral não usa a seleção",
};

/** A job that breaks leaves no result, and that is a failure. */
async function outcomeOf(job: Job): Promise<Outcome> {
  try {
    return await job.run();
  } catch (error) {
    return { failures: [{ where: job.name, reason: `não deixou resultado: ${String(error)}` }] };
  }
}
