import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { InstallationControl } from "../src/api/installation-control.ts";
import type { Command } from "../src/api/types.ts";

type Answer = Awaited<ReturnType<InstallationControl["stop"]>>;

export type InstallationControlSetup = {
  /** Again over the same records, as after a restart in this mode. */
  open: (mode: "controller" | "cli") => Promise<InstallationControl>;
  /** Since when the Installation withholds what a stop withholds, by a read. null: it does not. */
  stoppingSince: () => Promise<string | null>;
  /** Time goes by. */
  later: () => void;
  /** Uses the identity in another act. */
  useElsewhere: (command: Command) => Promise<void>;
};

const command = { id: "1-6a3f0c52-0d3b-4d0e-9f57-3c1f2f0a7b11", author: "ops" };
const another = { id: "1-b1c7de90-58a4-4c39-8a55-91d0c7c5e222", author: "ana" };
const old = { id: "0-c92e4f1a-7b06-4a7e-b8a3-20d6e1f4a333", author: "ops" };

export const installationControlContractTests = contractTests<
  InstallationControl,
  InstallationControlSetup
>("installation-control", "provided", {
  stop: {
    stopping: {
      "it holds at once": async ({ open, stoppingSince }) => {
        const control = await open("controller");
        assert.isNull(await stoppingSince());
        const answer = await control.stop({ command });
        assert.isNotNull(await stoppingSince());
        return answer;
      },
      "another identity finds the same stop": async ({ open, stoppingSince, later }) => {
        const control = await open("controller");
        await control.stop({ command });
        const since = await stoppingSince();
        later();
        const answer = await control.stop({ command: another });
        assert.equal(await stoppingSince(), since);
        return answer;
      },
      "the same identity, after a restart, stops nothing": async ({ open, stoppingSince }) => {
        const answer = await (await open("controller")).stop({ command });
        const control = await open("controller");
        assert.deepEqual(await control.stop({ command }), answer);
        assert.isNull(await stoppingSince());
        return answer;
      },
      "the same identity, twice at the same time": async ({ open, stoppingSince }) => {
        const control = await open("controller");
        const [answer, repeated] = await Promise.all([
          control.stop({ command }),
          control.stop({ command }),
        ]);
        assert.deepEqual(repeated, answer);
        assert.isNotNull(await stoppingSince());
        return answer;
      },
    },
    "not-running": {
      "with the CLI, also when it is repeated to a Controller": async (setup) => {
        const answer = await (await setup.open("cli")).stop({ command });
        const control = await setup.open("controller");
        assert.deepEqual(await control.stop({ command }), answer);
        assert.isNull(await setup.stoppingSince());
        return answer;
      },
    },
    conflict: {
      "the identity was used by another act": async ({ open, stoppingSince, useElsewhere }) => {
        const control = await open("controller");
        await useElsewhere(command);
        const answer = await control.stop({ command });
        assert.isNull(await stoppingSince());
        return answer;
      },
    },
    "stale-epoch": {
      "an identity of the Epoch 0, also when it is repeated": async ({ open, stoppingSince }) => {
        const control = await open("controller");
        const answer = await control.stop({ command: old });
        assert.deepEqual(await control.stop({ command: old }), answer);
        assert.isNull(await stoppingSince());
        return answer;
      },
    },
  },
});

/** `mode`: whether there is a Controller. `elsewhere`: the identities that another act used. */
export function installationControlStandIn(): InstallationControl & {
  mode: "controller" | "cli";
  isStopping: boolean;
  readonly elsewhere: Set<string>;
} {
  const kept = new Map<string, Answer>();
  return {
    mode: "controller",
    isStopping: false,
    elsewhere: new Set(),
    async stop({ command: { id } }) {
      const known = kept.get(id);
      if (known) return known;
      if (this.elsewhere.has(id)) return { kind: "conflict" };
      const kind = this.mode === "controller" ? "stopping" : "not-running";
      const answer: Answer = { kind: id.startsWith("0-") ? "stale-epoch" : kind };
      this.isStopping ||= answer.kind === "stopping";
      kept.set(id, answer);
      return answer;
    },
  };
}
