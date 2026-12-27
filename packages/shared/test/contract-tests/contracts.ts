// It runs inside `contract-tests.test.ts`, in a Vitest of its own, because part of it has to fail.
import { contractTests } from "../../src/contract-tests/index.ts";

type Slots = {
  request(): Promise<{ kind: "granted"; slot: number } | { kind: "full" }>;
};

const slotsContractTests = contractTests<Slots, Slots>("slots", "inverted", {
  request: {
    granted: { "with a free slot": (slots) => slots.request() },
    full: { "without a free slot": (slots) => slots.request() },
  },
});

const alwaysGrants = async (): Promise<Slots> => ({
  request: async () => ({ kind: "granted", slot: 1 }),
});

slotsContractTests("stand-in", alwaysGrants);
slotsContractTests("real", alwaysGrants, { request: { full: "it has no limit" } });
