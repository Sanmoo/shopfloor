import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { PreservationDiscard } from "../src/api/preservation-discard.ts";
import type { Owner } from "../src/api/types.ts";

/** A sandbox of `owner` runs, is in use, and has the episode `e1` open. */
export type PreservationDiscardSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<PreservationDiscard>;
  owner: Owner;
  /** Engineering closes `e1`: the progress was kept, or its loss was recorded. */
  closeEpisode: () => Promise<void>;
  /** Engineering opens `e2`, after `e1` was closed. */
  openAnother: () => Promise<void>;
  /** Execution lets go of the sandbox. */
  releaseUse: () => Promise<void>;
  /** Whether the sandbox still runs, after everything that is due now. */
  isRunning: () => Promise<boolean>;
};

export const preservationDiscardContractTests = contractTests<
  PreservationDiscard,
  PreservationDiscardSetup
>("preservation-discard", "provided", {
  discard: {
    released: {
      "the sandbox still waits for the use": async (setup) => {
        const { open, owner, releaseUse, isRunning } = setup;
        const answer = await (await open()).discard({ owner, episode: "e1", act: "a1" });
        assert.isTrue(await isRunning());
        await releaseUse();
        assert.isFalse(await isRunning());
        return answer;
      },
      "the use was over, and the sandbox ends": async (setup) => {
        const { open, owner, releaseUse, isRunning } = setup;
        const discards = await open();
        await releaseUse();
        assert.isTrue(await isRunning());
        const answer = await discards.discard({ owner, episode: "e1", act: "a1" });
        assert.isFalse(await isRunning());
        return answer;
      },
      "once more, also after a restart and with the episode closed": async (setup) => {
        const { open, owner, closeEpisode } = setup;
        const e1 = { owner, episode: "e1", act: "a1" };
        await (await open()).discard(e1);
        assert.equal((await (await open()).discard(e1)).kind, "released");
        await closeEpisode();
        return await (await open()).discard(e1);
      },
    },
    "episode-closed": {
      "the sandbox stays, also without the use": async (setup) => {
        const { open, owner, closeEpisode, releaseUse, isRunning } = setup;
        const discards = await open();
        await closeEpisode();
        const answer = await discards.discard({ owner, episode: "e1", act: "a1" });
        await releaseUse();
        assert.isTrue(await isRunning());
        return answer;
      },
      "it does not discard the one that opened after it": async (setup) => {
        const { open, owner, closeEpisode, openAnother, releaseUse, isRunning } = setup;
        const discards = await open();
        await closeEpisode();
        await openAnother();
        const answer = await discards.discard({ owner, episode: "e1", act: "a1" });
        await releaseUse();
        assert.isTrue(await isRunning());
        return answer;
      },
    },
    "unknown-episode": {
      "it does not exist": async ({ open, owner, releaseUse, isRunning }) => {
        const discards = await open();
        const answer = await discards.discard({ owner, episode: "e2", act: "a1" });
        await releaseUse();
        assert.isTrue(await isRunning());
        return answer;
      },
      "it is of another owner": async ({ open, releaseUse, isRunning }) => {
        const other = { type: "work", unit: "W2" } as const;
        const discards = await open();
        const answer = await discards.discard({ owner: other, episode: "e1", act: "a1" });
        await releaseUse();
        assert.isTrue(await isRunning());
        return answer;
      },
    },
  },
});

export type PreservationDiscardControls = {
  /** The unit that has each episode, and whether it is open. */
  readonly episodes: Map<string, { readonly unit: string; readonly isOpen: boolean }>;
  /** The act that discarded each episode. */
  readonly discarded: Map<string, string>;
};

export function preservationDiscardStandIn(): PreservationDiscard & PreservationDiscardControls {
  const episodes: PreservationDiscardControls["episodes"] = new Map();
  const discarded = new Map<string, string>();
  return {
    episodes,
    discarded,
    async discard({ owner, episode, act }) {
      const known = episodes.get(episode);
      if (known?.unit !== owner.unit) return { kind: "unknown-episode" };
      if (discarded.has(episode)) return { kind: "released" };
      if (!known.isOpen) return { kind: "episode-closed" };
      discarded.set(episode, act);
      return { kind: "released" };
    },
  };
}
