import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { SlotOccupation } from "../src/api/slot-occupation.ts";

type Read = Awaited<ReturnType<SlotOccupation["read"]>>;

/** The provider `main` has one slot. It is 10:00:00 of 2026-12-28. */
export type SlotOccupationSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<SlotOccupation>;
  /** W1 gets the slot, and a sandbox in it. */
  take: () => Promise<void>;
  /** At 11:00:00 the slot of W1 begins to end, and the provider does not confirm the end of the sandbox. */
  end: () => Promise<void>;
  /** The team applies a Configuration where `main` has this capacity. null: there is none yet. */
  configure: (capacity: number | null) => void;
};

const inUse: Read["slots"][number] = {
  owner: { type: "work", unit: "W1" },
  provider: "main",
  state: "granted",
  since: "2026-12-28T10:00:00.000Z",
  waiting: [
    { code: "use-open", text: "Execução ainda usa a Sandbox." },
    { code: "preservation-open", text: "O progresso ainda não está guardado." },
  ],
};
const ending: Read["slots"][number] = {
  ...inUse,
  state: "ending",
  since: "2026-12-28T11:00:00.000Z",
  waiting: [{ code: "cessation-unconfirmed", text: "O provedor não confirmou o fim da Sandbox." }],
};
/** What is read of the slot of W1, before and after it begins to end. */
export const slotOfW1 = { inUse, ending };

async function reads(
  { open }: SlotOccupationSetup,
  limit: number,
  slots: Read["slots"],
): Promise<Read> {
  const answer = await (await open()).read();
  assert.deepEqual(answer, { kind: "read", total: { limit, taken: slots.length }, slots });
  return answer;
}

export const slotOccupationContractTests = contractTests<SlotOccupation, SlotOccupationSetup>(
  "slot-occupation",
  "provided",
  {
    read: {
      read: {
        "nobody has a slot": (setup) => reads(setup, 1, []),
        "without a Configuration there is none to give": async (setup) => {
          setup.configure(null);
          return await reads(setup, 0, []);
        },
        "one in use": async (setup) => {
          await setup.take();
          return await reads(setup, 1, [inUse]);
        },
        "one that is ending, since it began to end": async (setup) => {
          await setup.take();
          await setup.end();
          return await reads(setup, 1, [ending]);
        },
        "more than the limit, after the team reduced it": async (setup) => {
          await setup.take();
          setup.configure(0);
          return await reads(setup, 0, [inUse]);
        },
      },
    },
  },
);

/** `kept`: what it reads from now on. */
export function slotOccupationStandIn(): SlotOccupation & { kept: Omit<Read, "kind"> } {
  return {
    kept: { total: { limit: 1, taken: 0 }, slots: [] },
    async read() {
      return { kind: "read", ...this.kept };
    },
  };
}
