import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { SandboxProvider, SandboxProviders } from "../src/api/sandbox-providers.ts";

type Optional = "region" | "size";
type Written = readonly (Omit<SandboxProvider, Optional> &
  Partial<Pick<SandboxProvider, Optional>>)[];

type Configured = Extract<Awaited<ReturnType<SandboxProviders["current"]>>, { kind: "configured" }>;

export type SandboxProvidersSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<SandboxProviders>;
  /** The team applies a Configuration with these providers. */
  apply: (written: Written) => Promise<void>;
  /** The same, but the file has a problem somewhere else. */
  applyRefused: (written: Written) => Promise<void>;
};

/** Without what is optional. */
const main = {
  name: "main",
  type: "lizard",
  capacity: 1,
  key: "lizard-key",
  project: "prj_123",
} as const;
const reserva = {
  name: "reserva",
  type: "lizard",
  capacity: 0,
  key: "other-key",
  project: "prj_456",
  region: "eu-west-1",
  size: "big",
} as const;

export const sandboxProvidersContractTests = contractTests<SandboxProviders, SandboxProvidersSetup>(
  "sandbox-providers",
  "provided",
  {
    current: {
      configured: {
        "a new revision holds in the next read, and a refused one does not": async (setup) => {
          const sandboxProviders = await setup.open();
          await setup.apply([main]);
          assert.deepEqual(await sandboxProviders.current(), {
            kind: "configured",
            providers: [{ ...main, region: "us-east-1", size: "small" }],
          });
          await setup.apply([reserva, main]);
          await setup.applyRefused([main]);
          const answer = await sandboxProviders.current();
          assert.deepEqual(answer, {
            kind: "configured",
            providers: [reserva, { ...main, region: "us-east-1", size: "small" }],
          });
          return answer;
        },
        "the same after a restart": async ({ open, apply }) => {
          await apply([main]);
          const answer = await (await open()).current();
          assert.deepEqual(answer, {
            kind: "configured",
            providers: [{ ...main, region: "us-east-1", size: "small" }],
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
export function sandboxProvidersStandIn(): SandboxProviders & {
  values: Omit<Configured, "kind"> | null;
} {
  return {
    values: null,
    async current() {
      return this.values ? { kind: "configured", ...this.values } : { kind: "not-configured" };
    },
  };
}
