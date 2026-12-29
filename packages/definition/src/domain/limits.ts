import type { Finding } from "../api/types.ts";
import type { WrittenLimits, WrittenProcess } from "./content.ts";
import { errorIn, warningIn } from "./diagnostic.ts";
import type { Visit } from "./paths.ts";

const names = { attempts: "attempts", minutes: "minutes", costMicroUsd: "costUsd" } as const;
type Limit = keyof typeof names;

function missing(
  path: string,
  fix = "Declare-o na atividade ou em `limits` do processo.",
): Finding {
  return errorIn("missing-limit", path, `Falta o limite \`${path}\`.`, fix);
}

function aboveTotal(path: string, limit: Limit, value: number, total: number): Finding {
  const [own, whole] = [value, total].map((amount) =>
    limit === "costMicroUsd" ? `US$ ${amount / 1_000_000}` : amount,
  );
  const message = `O limite da atividade, ${own}, passa do total do processo, ${whole}.`;
  const fix = "Baixe o da atividade ou suba o total.";
  return warningIn("activity-limit-above-total", path, message, fix);
}

function checkTotal(path: string, total: WrittenLimits): Finding[] {
  const lacks = (["minutes", "costMicroUsd"] as const).filter((limit) => !total[limit]);
  const fix = "Declare-o em `limits.total`, no processo.";
  if (lacks.length === 2) return [missing(path, fix)];
  return lacks.map((limit) => missing(`${path}.${names[limit]}`, fix));
}

type Needed = {
  readonly limit: Limit;
  readonly written: number | undefined;
  readonly block: string;
};

/** The limits that a step has to have, and the ones it does have. */
function neededBy({ step, path }: Visit): Needed[] {
  if (step.kind === "choose" || step.kind === "end") return [];
  const written: WrittenLimits = step.limits;
  const needed: Limit[] =
    step.kind === "agent" ? ["attempts", "minutes", "costMicroUsd"] : ["attempts"];
  return needed.map((limit) => ({ limit, written: written[limit], block: `${path}.limits` }));
}

/** Of a process, and of its steps: each one takes from the process what it does not have. */
export function checkLimits(
  process: string,
  { total, activity }: WrittenProcess["limits"],
  visits: readonly Visit[],
): Finding[] {
  // Two steps may take the same limit of the process, and it is wrong only once.
  const found = new Map<string, Finding>();
  for (const { limit, written, block } of visits.flatMap(neededBy)) {
    const value = written ?? activity[limit];
    const max = (total as WrittenLimits)[limit];
    if (!value) {
      const path = `${block}.${names[limit]}`;
      found.set(path, missing(path));
    } else if (max && value > max) {
      const path = `${written ? block : `${process}.limits.activity`}.${names[limit]}`;
      found.set(path, aboveTotal(path, limit, value, max));
    }
  }
  return [...checkTotal(`${process}.limits.total`, total), ...found.values()];
}
