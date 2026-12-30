import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { SandboxPreservation } from "../src/api/sandbox-preservation.ts";

/** The sandbox `resource` was offered, and runs. */
export type SandboxPreservationSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<SandboxPreservation>;
  resource: string;
  /** Execution lets go of the sandbox. */
  releaseUse: () => Promise<void>;
  /** Whether the sandbox still runs, after everything that is due now. */
  isRunning: () => Promise<boolean>;
};

export const sandboxPreservationContractTests = contractTests<
  SandboxPreservation,
  SandboxPreservationSetup
>("sandbox-preservation", "provided", {
  release: {
    released: {
      "with the use open, the sandbox goes on, also when it is repeated": async (setup) => {
        const { open, resource, isRunning } = setup;
        await (await open()).release({ resource });
        assert.isTrue(await isRunning());
        const answer = await (await open()).release({ resource });
        assert.isTrue(await isRunning());
        return answer;
      },
      "it was the last protection, and the sandbox ends": async (setup) => {
        const { open, resource, releaseUse, isRunning } = setup;
        const preservation = await open();
        await releaseUse();
        assert.isTrue(await isRunning());
        const answer = await preservation.release({ resource });
        assert.isFalse(await isRunning());
        return answer;
      },
    },
  },
  openEpisode: {
    opened: {
      "the same one again, also after a restart": async ({ open, resource }) => {
        const e1 = { resource, episode: "e1" };
        const preservation = await open();
        await preservation.openEpisode(e1);
        await preservation.openEpisode(e1);
        return await (await open()).openEpisode(e1);
      },
      "one that was closed, repeated late, does not open again": async ({ open, resource }) => {
        const e1 = { resource, episode: "e1" };
        const e2 = { resource, episode: "e2" };
        const preservation = await open();
        for (const episode of [e1, e2]) {
          await preservation.openEpisode(episode);
          await preservation.closeEpisode(episode);
        }
        const answer = await preservation.openEpisode(e1);
        const next = await preservation.openEpisode({ resource, episode: "e3" });
        assert.equal(next.kind, "opened");
        return answer;
      },
    },
    "another-open": {
      "while the first one is open, also after a restart": async ({ open, resource }) => {
        await (await open()).openEpisode({ resource, episode: "e1" });
        const preservation = await open();
        const answer = await preservation.openEpisode({ resource, episode: "e2" });
        // The first one is still the open one.
        const again = await preservation.openEpisode({ resource, episode: "e1" });
        assert.equal(again.kind, "opened");
        return answer;
      },
    },
  },
  closeEpisode: {
    closed: {
      "another one may open": async ({ open, resource }) => {
        const preservation = await open();
        await preservation.openEpisode({ resource, episode: "e1" });
        const answer = await preservation.closeEpisode({ resource, episode: "e1" });
        const next = await preservation.openEpisode({ resource, episode: "e2" });
        assert.equal(next.kind, "opened");
        return answer;
      },
      "once more, and it does not close the one that opened after it": async (setup) => {
        const { open, resource } = setup;
        const preservation = await open();
        await preservation.openEpisode({ resource, episode: "e1" });
        await preservation.closeEpisode({ resource, episode: "e1" });
        await preservation.openEpisode({ resource, episode: "e2" });
        const answer = await preservation.closeEpisode({ resource, episode: "e1" });
        const next = await preservation.openEpisode({ resource, episode: "e3" });
        assert.equal(next.kind, "another-open");
        return answer;
      },
    },
  },
});

export type SandboxPreservationControls = {
  /** The sandboxes whose preservation was released. */
  readonly released: Set<string>;
  /** The open episode of each sandbox that has one. */
  readonly episodes: Map<string, string>;
};

export function sandboxPreservationStandIn(): SandboxPreservation & SandboxPreservationControls {
  const released = new Set<string>();
  const episodes = new Map<string, string>();
  const closed = new Set<string>();
  const keyOf = (resource: string, episode: string) => JSON.stringify([resource, episode]);
  return {
    released,
    episodes,
    async release({ resource }) {
      released.add(resource);
      return { kind: "released" };
    },
    async openEpisode({ resource, episode }) {
      if (closed.has(keyOf(resource, episode))) return { kind: "opened" };
      if ((episodes.get(resource) ?? episode) !== episode) return { kind: "another-open" };
      episodes.set(resource, episode);
      return { kind: "opened" };
    },
    async closeEpisode({ resource, episode }) {
      if (episodes.get(resource) === episode) {
        episodes.delete(resource);
        closed.add(keyOf(resource, episode));
      }
      return { kind: "closed" };
    },
  };
}
