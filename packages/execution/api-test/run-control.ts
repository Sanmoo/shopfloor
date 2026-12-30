import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { RunControl } from "../src/api/run-control.ts";
import type { Level } from "../src/api/types.ts";

type LevelOrder = { readonly version: number; readonly level: Level };

export type RunControlSetup = {
  /** Again over the same records, as after a restart: the Installation is not stopping anymore. */
  open: () => Promise<RunControl>;
  /** The Installation begins to stop. */
  stop: () => Promise<void>;
  /** The level that holds for the run. `free`, in version 0, when nobody set one. */
  levelOf: (run: string) => Promise<LevelOrder>;
  /** null: here no run has an agent. */
  agents: {
    /** An agent begins to work in the run. */
    begin: (run: string) => Promise<void>;
    /** Whether it is recorded that the agent has to end. */
    hasToEnd: (run: string) => Promise<boolean>;
  } | null;
};

const run = "r1";

export const runControlContractTests = contractTests<RunControl, RunControlSetup>(
  "run-control",
  "provided",
  {
    setLevel: {
      set: {
        "each level, also after a restart": async (setup) => {
          const levels = ["suspended", "interrupted", "free", "ended"] as const;
          for (const [index, level] of levels.entries()) {
            const order = { version: index + 1, level };
            const answer = await (await setup.open()).setLevel({ run, ...order });
            assert.equal(answer.kind, "set", level);
            await setup.open();
            assert.deepEqual(await setup.levelOf(run), order);
          }
          assert.deepEqual(await setup.levelOf("r2"), { version: 0, level: "free" });
          return { kind: "set" };
        },
        "when it answers, an agent that may not go on already has to end, also after a restart":
          async ({ open, agents }) => {
            let control = await open();
            for (const [each, stopping] of [
              [run, "interrupted"],
              ["r2", "ended"],
            ] as const) {
              await agents?.begin(each);
              for (const [index, level] of (["suspended", "free", stopping] as const).entries()) {
                await control.setLevel({ run: each, version: index + 1, level });
                const hasToEnd = await agents?.hasToEnd(each);
                if (agents) assert.equal(hasToEnd, level === stopping, level);
              }
              control = await open();
              if (agents) assert.isTrue(await agents.hasToEnd(each));
            }
            return await control.setLevel({ run, version: 4, level: "free" });
          },
        "a stricter one, in a stop": async ({ open, stop, levelOf }) => {
          const control = await open();
          await stop();
          for (const [index, level] of (["suspended", "interrupted", "ended"] as const).entries()) {
            const answer = await control.setLevel({ run, version: index + 1, level });
            assert.equal(answer.kind, "set", level);
          }
          assert.deepEqual(await levelOf(run), { version: 3, level: "ended" });
          return await control.setLevel({ run: "r2", version: 1, level: "ended" });
        },
        "the version refused in a stop, after the next start": async ({ open, stop }) => {
          const control = await open();
          await stop();
          const order = { run, version: 1, level: "free" } as const;
          assert.equal((await control.setLevel(order)).kind, "withheld");
          return await (await open()).setLevel(order);
        },
        "two at the same time: the newest holds": async ({ open, levelOf }) => {
          const control = await open();
          const [newest] = await Promise.all([
            control.setLevel({ run, version: 2, level: "interrupted" }),
            control.setLevel({ run, version: 1, level: "free" }),
          ]);
          const others = await Promise.all([
            control.setLevel({ run: "r2", version: 1, level: "free" }),
            control.setLevel({ run: "r2", version: 2, level: "interrupted" }),
          ]);
          assert.equal(others[1].kind, "set");
          for (const each of [run, "r2"])
            assert.deepEqual(await levelOf(each), { version: 2, level: "interrupted" });
          return newest;
        },
      },
      "not-newer": {
        "the same version, also with another level and after a restart": async (setup) => {
          const control = await setup.open();
          await control.setLevel({ run, version: 1, level: "suspended" });
          const other = await control.setLevel({ run, version: 1, level: "ended" });
          assert.equal(other.kind, "not-newer");
          const again = await setup.open();
          const answer = await again.setLevel({ run, version: 1, level: "suspended" });
          assert.deepEqual(await setup.levelOf(run), { version: 1, level: "suspended" });
          return answer;
        },
        "a lower version, which arrives late": async ({ open, levelOf }) => {
          const control = await open();
          await control.setLevel({ run, version: 3, level: "interrupted" });
          const answer = await control.setLevel({ run, version: 2, level: "free" });
          assert.deepEqual(await levelOf(run), { version: 3, level: "interrupted" });
          return answer;
        },
        "any version after `ended`, also after a restart": async ({ open, levelOf }) => {
          const control = await open();
          await control.setLevel({ run, version: 1, level: "ended" });
          for (const level of ["free", "ended"] as const) {
            const answer = await control.setLevel({ run, version: 2, level });
            assert.equal(answer.kind, "not-newer", level);
          }
          const answer = await (await open()).setLevel({ run, version: 3, level: "free" });
          assert.deepEqual(await levelOf(run), { version: 1, level: "ended" });
          return answer;
        },
        "in a stop, what was already recorded": async ({ open, stop }) => {
          const control = await open();
          await control.setLevel({ run, version: 1, level: "free" });
          await stop();
          return await control.setLevel({ run, version: 1, level: "free" });
        },
      },
      withheld: {
        "one that is not stricter, in a stop: nothing is recorded": async ({
          open,
          stop,
          levelOf,
        }) => {
          const control = await open();
          await control.setLevel({ run, version: 1, level: "interrupted" });
          await stop();
          const unknown = await control.setLevel({ run: "r2", version: 1, level: "free" });
          assert.equal(unknown.kind, "withheld");
          assert.deepEqual(await levelOf("r2"), { version: 0, level: "free" });
          for (const level of ["interrupted", "suspended"] as const) {
            const answer = await control.setLevel({ run, version: 2, level });
            assert.equal(answer.kind, "withheld", level);
          }
          const answer = await control.setLevel({ run, version: 2, level: "free" });
          assert.deepEqual(await levelOf(run), { version: 1, level: "interrupted" });
          return answer;
        },
      },
    },
  },
);

const fromTheLoosest: readonly Level[] = ["free", "suspended", "interrupted", "ended"];

/** `levels`: the one that holds for each run. */
export function runControlStandIn(): RunControl & {
  isStopping: boolean;
  readonly levels: Map<string, LevelOrder>;
} {
  return {
    isStopping: false,
    levels: new Map(),
    async setLevel({ run, version, level }) {
      const current = this.levels.get(run) ?? { version: 0, level: "free" };
      if (current.level === "ended" || version <= current.version) return { kind: "not-newer" };
      const isStricter = fromTheLoosest.indexOf(level) > fromTheLoosest.indexOf(current.level);
      if (this.isStopping && !isStricter) return { kind: "withheld" };
      this.levels.set(run, { version, level });
      return { kind: "set" };
    },
  };
}
