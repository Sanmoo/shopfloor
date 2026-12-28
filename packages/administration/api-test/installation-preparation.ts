import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { InstallationPreparation } from "../src/api/installation-preparation.ts";

export type InstallationPreparationSetup = {
  /** An empty root, whose socket has a path of this size. */
  openRoot: (socketBytes: number) => Promise<{
    preparation: InstallationPreparation;
    /** Puts a file in the root. `content` null: a folder. */
    add: (path: string, content: string | null) => Promise<void>;
    /** What is in the root, as `add` receives it. */
    contents: () => Promise<Record<string, string | null>>;
  }>;
};

export const installationPreparationContractTests = contractTests<
  InstallationPreparation,
  InstallationPreparationSetup
>("installation-preparation", "provided", {
  prepare: {
    prepared: {
      "an empty root, with 107 bytes in the path of the socket": async ({ openRoot }) => {
        const { preparation, contents } = await openRoot(107);
        const answer = await preparation.prepare();
        const created = ["credentials", "config.yaml"];
        assert.deepEqual(answer, { kind: "prepared", created, kept: [] });
        assert.hasAllKeys(await contents(), created);
        return answer;
      },
      repeated: async ({ openRoot }) => {
        const { preparation, contents } = await openRoot(107);
        await preparation.prepare();
        const before = await contents();
        const answer = await preparation.prepare();
        const kept = ["credentials", "config.yaml"];
        assert.deepEqual(answer, { kind: "prepared", created: [], kept });
        assert.deepEqual(await contents(), before);
        return answer;
      },
      "a `config.yaml` of the team, which stays as it was": async ({ openRoot }) => {
        const { preparation, add, contents } = await openRoot(107);
        const ours = "version: 1 # ours\r\n";
        await add("config.yaml", ours);
        const answer = await preparation.prepare();
        const [created, kept] = [["credentials"], ["config.yaml"]];
        assert.deepEqual(answer, { kind: "prepared", created, kept });
        assert.deepEqual(await contents(), { credentials: null, "config.yaml": ours });
        return answer;
      },
      "only the folder was there": async ({ openRoot }) => {
        const { preparation, add } = await openRoot(107);
        await add("credentials", null);
        const answer = await preparation.prepare();
        const [created, kept] = [["config.yaml"], ["credentials"]];
        assert.deepEqual(answer, { kind: "prepared", created, kept });
        return answer;
      },
    },
    "root-too-long": {
      "108 bytes in the path of the socket: nothing is created": async ({ openRoot }) => {
        const { preparation, contents } = await openRoot(108);
        const answer = await preparation.prepare();
        assert.deepEqual(answer, { kind: "root-too-long", socketBytes: 108 });
        assert.deepEqual(await contents(), {});
        return answer;
      },
    },
  },
});

/** `root`: what is in it, by the path. null: a folder. */
export function installationPreparationStandIn(
  socketBytes: number,
  root = new Map<string, string | null>(),
): InstallationPreparation {
  return {
    async prepare() {
      if (socketBytes > 107) return { kind: "root-too-long", socketBytes };
      const paths = ["credentials", "config.yaml"];
      const kept = paths.filter((path) => root.has(path));
      const created = paths.filter((path) => !root.has(path));
      for (const path of created) root.set(path, path === "credentials" ? null : "version: 1\n");
      return { kind: "prepared", created, kept };
    },
  };
}
