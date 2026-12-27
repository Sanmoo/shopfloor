import { bypassesLimit } from "./bypasses.ts";
import { casesLimit } from "./cases.ts";
import { contractsLimit } from "./contracts.ts";
import { dependenciesLimit } from "./dependencies.ts";
import { partsLimit } from "./parts.ts";
import { structureLimit } from "./structure.ts";
import type { Accusation, Tree } from "./tree.ts";

const limits = [
  partsLimit,
  dependenciesLimit,
  contractsLimit,
  structureLimit,
  bypassesLimit,
  casesLimit,
];

/** Everything that the limits of the architecture refuse. Empty: approved. */
export function accusations(tree: Tree): readonly Accusation[] {
  return limits.flatMap((limit) => limit(tree));
}
