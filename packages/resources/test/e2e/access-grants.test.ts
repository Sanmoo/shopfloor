import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { accessGrantsContractTests, accessGrantsStandIn } from "../../api-test/access-grants.ts";
import { markedCredential, resourcesFor } from "./resources.ts";

accessGrantsContractTests("stand-in", async () => {
  const grants = accessGrantsStandIn();
  return {
    open: async () => grants,
    pathOf: (reference) => `/credentials/${reference}`,
    remove: (reference) => void grants.refused.set(reference, "not-provisioned"),
    restore: (reference) => void grants.refused.delete(reference),
    reserve: (reference) => void grants.refused.set(reference, "reserved"),
  };
});

accessGrantsContractTests("real", async (t) => {
  const { credentials, neighbors, open } = resourcesFor(t);
  const pathOf = (reference: string) => join(credentials, reference);
  const awayOf = (reference: string) => join(credentials, `${reference}.away`);
  mkdirSync(pathOf("login"), { mode: 0o700 });
  for (const name of ["login/auth.json", "docs-key", "wiki-key"]) {
    writeFileSync(pathOf(name), markedCredential, { mode: 0o600 });
  }
  return {
    open: async () => (await open()).accessGrants,
    pathOf,
    remove: (reference) => renameSync(pathOf(reference), awayOf(reference)),
    restore: (reference) => renameSync(awayOf(reference), pathOf(reference)),
    reserve: (reference) => {
      neighbors.reservedReferences.values = { references: ["lizard-key", reference] };
    },
  };
});
