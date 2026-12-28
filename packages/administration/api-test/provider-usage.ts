import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { CredentialUsage, ProviderUsage, Window } from "../src/api/provider-usage.ts";

type Viewed = Awaited<ReturnType<ProviderUsage["view"]>>;

export type ProviderUsageSetup = {
  /** With a Controller, which has read this of each quota, and has these windows open. */
  controller: (
    credentials: readonly CredentialUsage[],
    windows: readonly Window[],
  ) => ProviderUsage;
  /** Without one. The windows are the ones still open in the file. */
  cli: (windows: readonly Window[]) => ProviderUsage;
};

const credential = "github:123456";
const quotas: readonly CredentialUsage[] = [
  {
    credential,
    buckets: [
      { bucket: "core", remaining: 4990, readAt: "2026-12-24T10:00:00.000Z" },
      { bucket: "graphql", remaining: 0, readAt: "2026-12-24T10:00:05.000Z" },
    ],
  },
];
const windows: readonly Window[] = [
  { credential, bucket: "graphql", until: "2026-12-24T11:00:00.000Z" },
  { credential, bucket: null, until: "2026-12-24T10:01:00.000Z" },
];

async function viewed(usage: ProviderUsage, expected: Viewed): Promise<Viewed> {
  const answer = await usage.view();
  assert.deepEqual(answer, expected);
  return answer;
}

export const providerUsageContractTests = contractTests<ProviderUsage, ProviderUsageSetup>(
  "provider-usage",
  "provided",
  {
    view: {
      counted: {
        "two buckets of a credential": ({ controller }) =>
          viewed(controller(quotas, []), { kind: "counted", credentials: quotas, windows: [] }),
        "nothing was read yet": ({ controller }) =>
          viewed(controller([], []), { kind: "counted", credentials: [], windows: [] }),
        "with windows open": ({ controller }) =>
          viewed(controller([], windows), { kind: "counted", credentials: [], windows }),
      },
      "windows-only": {
        "with windows open": ({ cli }) => viewed(cli(windows), { kind: "windows-only", windows }),
        "without any": ({ cli }) => viewed(cli([]), { kind: "windows-only", windows: [] }),
      },
    },
  },
);

/** `usage`: what it shows from now on. */
export function providerUsageStandIn(): ProviderUsage & { usage: Viewed } {
  return {
    usage: { kind: "counted", credentials: [], windows: [] },
    async view() {
      return this.usage;
    },
  };
}
