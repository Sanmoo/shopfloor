import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ReservedReferences } from "../src/api/reserved-references.ts";

type Written = { readonly privateKey: string; readonly providerKeys: readonly string[] };
type Configured = Extract<
  Awaited<ReturnType<ReservedReferences["current"]>>,
  { kind: "configured" }
>;

export type ReservedReferencesSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<ReservedReferences>;
  /** The team applies a Configuration with these references: of the GitHub App, and of each provider. */
  apply: (written: Written) => Promise<void>;
  /** The same, but the file has a problem somewhere else. */
  applyRefused: (written: Written) => Promise<void>;
};

export const reservedReferencesContractTests = contractTests<
  ReservedReferences,
  ReservedReferencesSetup
>("reserved-references", "provided", {
  current: {
    configured: {
      "a new revision holds in the next read, and a refused one does not": async (setup) => {
        const reservedReferences = await setup.open();
        await setup.apply({ privateKey: "github-app.pem", providerKeys: ["z-key", "a-key"] });
        assert.deepEqual(await reservedReferences.current(), {
          kind: "configured",
          references: ["a-key", "github-app.pem", "z-key"],
        });
        await setup.apply({ privateKey: "same", providerKeys: ["same", "same"] });
        await setup.applyRefused({
          privateKey: "github-app.pem",
          providerKeys: ["z-key", "a-key"],
        });
        const answer = await reservedReferences.current();
        assert.deepEqual(answer, { kind: "configured", references: ["same"] });
        return answer;
      },
      "the same after a restart": async ({ open, apply }) => {
        await apply({ privateKey: "github-app.pem", providerKeys: ["z-key", "a-key"] });
        const answer = await (await open()).current();
        assert.deepEqual(answer, {
          kind: "configured",
          references: ["a-key", "github-app.pem", "z-key"],
        });
        return answer;
      },
    },
    "not-configured": {
      "a new Installation": async ({ open }) => await (await open()).current(),
    },
  },
});

/** `values`: what holds from now on. null: no Configuration. */
export function reservedReferencesStandIn(): ReservedReferences & {
  values: Omit<Configured, "kind"> | null;
} {
  return {
    values: null,
    async current() {
      return this.values ? { kind: "configured", ...this.values } : { kind: "not-configured" };
    },
  };
}
