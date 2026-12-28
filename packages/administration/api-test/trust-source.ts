import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { TrustSource } from "../src/api/trust-source.ts";

type Written = { readonly source: string; readonly branch: string };
type Configured = Extract<Awaited<ReturnType<TrustSource["current"]>>, { kind: "configured" }>;

export type TrustSourceSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<TrustSource>;
  /** The team applies a Configuration with this source. */
  apply: (written: Written) => Promise<void>;
  /** The same, but the file has a problem somewhere else. */
  applyRefused: (written: Written) => Promise<void>;
};

export const trustSourceContractTests = contractTests<TrustSource, TrustSourceSetup>(
  "trust-source",
  "provided",
  {
    current: {
      configured: {
        "a new revision holds in the next read, and a refused one does not": async (setup) => {
          const trustSource = await setup.open();
          await setup.apply({ source: "acme/factory-definition", branch: "main" });
          assert.deepEqual(await trustSource.current(), {
            kind: "configured",
            revision: 1,
            source: "acme/factory-definition",
            branch: "main",
            apply: "explicit",
          });
          await setup.apply({ source: "/srv/definition", branch: "release/2027" });
          await setup.applyRefused({ source: "acme/factory-definition", branch: "main" });
          const answer = await trustSource.current();
          assert.deepEqual(answer, {
            kind: "configured",
            revision: 2,
            source: "/srv/definition",
            branch: "release/2027",
            apply: "explicit",
          });
          return answer;
        },
        "the same after a restart": async ({ open, apply }) => {
          await apply({ source: "acme/factory-definition", branch: "main" });
          const answer = await (await open()).current();
          assert.deepEqual(answer, {
            kind: "configured",
            revision: 1,
            source: "acme/factory-definition",
            branch: "main",
            apply: "explicit",
          });
          return answer;
        },
      },
      "not-configured": {
        "a new Installation": async ({ open }) => await (await open()).current(),
      },
    },
  },
);

/** `values`: what holds from now on. null: no Configuration. */
export function trustSourceStandIn(): TrustSource & { values: Omit<Configured, "kind"> | null } {
  return {
    values: null,
    async current() {
      return this.values ? { kind: "configured", ...this.values } : { kind: "not-configured" };
    },
  };
}
