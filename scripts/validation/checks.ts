import type { Check } from "./check.ts";
import { architecture } from "./checks/architecture.ts";
import { commitMessages } from "./checks/commit-messages.ts";
import { duplication } from "./checks/duplication.ts";
import { formatting } from "./checks/formatting.ts";
import { linter } from "./checks/linter.ts";
import { links } from "./checks/links.ts";
import { plantedViolations } from "./checks/planted-violations.ts";
import { scenarios } from "./checks/scenarios.ts";
import { tests } from "./checks/tests.ts";
import { types } from "./checks/types.ts";

/**
 * Every check of the repository, and the only place where one registers: with an import above and a
 * line below. Each one decides by itself, in `jobs`, when it runs. They start in this order.
 */
export const checks: readonly Check[] = [
  tests, // The longest: it starts first. It also measures the coverage
  scenarios,
  types,
  linter,
  formatting,
  duplication,
  links,
  commitMessages,
  architecture,
  plantedViolations, // Many, and short: they fill the end
];
