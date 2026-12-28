import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { InstallationChanges } from "../src/api/installation-changes.ts";

type Answer = Awaited<ReturnType<InstallationChanges["changed"]>>;

export type InstallationChangesSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<InstallationChanges>;
  /** null: it records nothing, and only wakes its own loop. */
  owing: {
    /** Changes the Installation in something that concerns the implementer. */
    change: () => Promise<void>;
    /** What it has recorded that it owes because of the change. */
    owed: () => Promise<readonly unknown[]>;
  } | null;
};

export const installationChangesContractTests = contractTests<
  InstallationChanges,
  InstallationChangesSetup
>("installation-changes", "inverted", {
  changed: {
    noted: {
      "what it now owes is already recorded, and stays after a restart": async (setup) => {
        const { open, owing } = setup;
        const changes = await open();
        await owing?.change();
        const answer = await changes.changed();
        const owed = await owing?.owed();
        if (owed) assert.isNotEmpty(owed);
        await open();
        assert.deepEqual(await owing?.owed(), owed);
        return answer;
      },
      "once more, also after a restart, changes nothing": async ({ open, owing }) => {
        await owing?.change();
        const changes = await open();
        await changes.changed();
        const owed = await owing?.owed();
        await changes.changed();
        const answer = await (await open()).changed();
        assert.deepEqual(await owing?.owed(), owed);
        return answer;
      },
    },
  },
});

/** `answer`: what it says from now on. A promise makes it late. `told`: how many times it was called. */
export function installationChangesStandIn(): InstallationChanges & {
  answer: Answer | Promise<Answer>;
  told: number;
} {
  return {
    answer: { kind: "noted" },
    told: 0,
    async changed() {
      this.told += 1;
      return await this.answer;
    },
  };
}
