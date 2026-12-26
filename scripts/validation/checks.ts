import type { Check } from "./check.ts";
import { architecture } from "./checks/architecture.ts";
import { commitMessages } from "./checks/commit-messages.ts";
import { duplication } from "./checks/duplication.ts";
import { formatting } from "./checks/formatting.ts";
import { isolation } from "./checks/isolation.ts";
import { linter } from "./checks/linter.ts";
import { links } from "./checks/links.ts";
import { plantedViolations } from "./checks/planted-violations.ts";
import { scenarios } from "./checks/scenarios.ts";
import { tests } from "./checks/tests.ts";
import { types } from "./checks/types.ts";

/**
 * Every check of the repository, and the only place where one registers: with an import above and a
 * line below. Each one says by itself when it runs: in `jobs` and, for the full validation, in `full`.
 * They start in this order.
 */
export const checks: readonly Check[] = [
  tests, // The longest: it starts first. It also measures the coverage
  isolation,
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
