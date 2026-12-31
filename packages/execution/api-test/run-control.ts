import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { RunControl } from "../src/api/run-control.ts";
import type { Final, Level } from "../src/api/types.ts";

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
  /** The run started, and needs an environment. Answers the need. */
  needEnvironment: (run: string) => Promise<string>;
  /** The allocation that the run took does not serve any more: it is released, and the run needs another one. Answers the new need. */
  release: (run: string) => Promise<string>;
  /** The run, started if it was not, finished so. Answers what it spent. */
  finish: (run: string, outcome: Final["outcome"]) => Promise<Final["spent"]>;
  /** The run started, and waits because its model has no quota. It is the same model for every run. */
  waitForQuota: (run: string) => Promise<void>;
  /** Until the run does not wait for quota any more. */
  goOn: (run: string) => Promise<void>;
};

const run = "r1";
/** The runs of the cases, and how each one finished. */
const outcomes = [
  ["r2", "concluded"],
  [run, "ended"],
] as const;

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
      final: {
        "a run that concluded, and one that ended, also with an order of before and in a stop: nothing changes":
          async (setup) => {
            for (const [each] of outcomes)
              await (await setup.open()).setLevel({ run: each, version: 1, level: "suspended" });
            const answers: Final[] = [];
            for (const [each, outcome] of outcomes)
              answers.push({ kind: "final", outcome, spent: await setup.finish(each, outcome) });
            const control = await setup.open();
            const asked = async () => {
              for (const [index, [each]] of outcomes.entries())
                for (const [version, level] of [
                  [1, "suspended"],
                  [2, "free"],
                  [3, "ended"],
                ] as const) {
                  const answer = await control.setLevel({ run: each, version, level });
                  assert.deepEqual(answer, answers[index]);
                  const known = { version: 1, level: "suspended" } as const;
                  assert.deepEqual(await setup.levelOf(each), known);
                }
            };
            await asked();
            await setup.stop();
            await asked();
            return answers[0]!;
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
    provideEnvironment: {
      taken: {
        "the same need with the same allocation, always, also in a stop and after a restart":
          async (setup) => {
            const need = await setup.needEnvironment(run);
            const control = await setup.open();
            const answers = await Promise.all([
              control.provideEnvironment({ run, need, allocation: "a1" }),
              control.provideEnvironment({ run, need, allocation: "a1" }),
            ]);
            assert.deepEqual(answers, [{ kind: "taken" }, { kind: "taken" }]);
            await setup.stop();
            assert.deepEqual(await control.provideEnvironment({ run, need, allocation: "a1" }), {
              kind: "taken",
            });
            return await (await setup.open()).provideEnvironment({ run, need, allocation: "a1" });
          },
        "after it was released, and the next need gets another one": async (setup) => {
          const need = await setup.needEnvironment(run);
          await (await setup.open()).provideEnvironment({ run, need, allocation: "a1" });
          const next = await setup.release(run);
          assert.notEqual(next, need);
          const control = await setup.open();
          const again = await control.provideEnvironment({ run, need, allocation: "a1" });
          assert.equal(again.kind, "taken");
          return await control.provideEnvironment({ run, need: next, allocation: "a2" });
        },
        "at a level that lets nothing begin": async ({ needEnvironment, open }) => {
          const need = await needEnvironment(run);
          const control = await open();
          await control.setLevel({ run, version: 1, level: "interrupted" });
          return await control.provideEnvironment({ run, need, allocation: "a1" });
        },
      },
      "not-needed": {
        "two allocations at the same time: only one is taken, also after a restart": async (
          setup,
        ) => {
          const need = await setup.needEnvironment(run);
          const control = await setup.open();
          const [one, other] = await Promise.all([
            control.provideEnvironment({ run, need, allocation: "a1" }),
            control.provideEnvironment({ run, need, allocation: "a2" }),
          ]);
          assert.equal(one.kind, "taken");
          assert.equal(other.kind, "not-needed");
          return await (await setup.open()).provideEnvironment({ run, need, allocation: "a2" });
        },
        "a need that is not the one of now, which stays open": async (setup) => {
          const need = await setup.needEnvironment(run);
          const control = await setup.open();
          const another = { run, need: "another", allocation: "a1" };
          const answer = await control.provideEnvironment(another);
          const taken = await control.provideEnvironment({ run, need, allocation: "a2" });
          assert.equal(taken.kind, "taken");
          return answer;
        },
        "the end of the run was asked for, also in a stop": async (setup) => {
          const need = await setup.needEnvironment(run);
          const control = await setup.open();
          await control.setLevel({ run, version: 1, level: "ended" });
          await setup.stop();
          return await control.provideEnvironment({ run, need, allocation: "a1" });
        },
      },
      withheld: {
        "in a stop: nothing is recorded, and it is taken after the next start": async (setup) => {
          const need = await setup.needEnvironment(run);
          const control = await setup.open();
          await setup.stop();
          const answer = await control.provideEnvironment({ run, need, allocation: "a1" });
          const again = await setup.open();
          const other = await again.provideEnvironment({ run, need, allocation: "a2" });
          assert.equal(other.kind, "taken");
          return answer;
        },
      },
    },
    retryQuota: {
      accepted: {
        "it goes on at once, and so does every other run that waits for the same model": async (
          setup,
        ) => {
          await setup.waitForQuota(run);
          await setup.waitForQuota("r2");
          const answer = await (await setup.open()).retryQuota({ run });
          await setup.goOn(run);
          await setup.goOn("r2");
          return answer;
        },
      },
      "not-waiting": {
        "it waits for an environment": async ({ needEnvironment, open }) => {
          await needEnvironment(run);
          return await (await open()).retryQuota({ run });
        },
        "again: it already goes on": async ({ waitForQuota, open }) => {
          await waitForQuota(run);
          const control = await open();
          const answers = await Promise.all([
            control.retryQuota({ run }),
            control.retryQuota({ run }),
          ]);
          assert.deepEqual(answers.map(({ kind }) => kind).toSorted(), ["accepted", "not-waiting"]);
          return await control.retryQuota({ run });
        },
        "the end of the run was asked for, also in a stop": async ({
          waitForQuota,
          open,
          stop,
        }) => {
          await waitForQuota(run);
          const control = await open();
          await control.setLevel({ run, version: 1, level: "ended" });
          await stop();
          return await control.retryQuota({ run });
        },
      },
      final: {
        "a run that concluded, and one that ended while it waited, also in a stop: nobody goes on":
          async (setup) => {
            await setup.waitForQuota(run);
            const answers: Final[] = [];
            for (const [each, outcome] of outcomes)
              answers.push({ kind: "final", outcome, spent: await setup.finish(each, outcome) });
            const control = await setup.open();
            const asked = async () => {
              for (const [index, [each]] of outcomes.entries())
                assert.deepEqual(await control.retryQuota({ run: each }), answers[index]);
            };
            await asked();
            await setup.stop();
            await asked();
            return answers[0]!;
          },
      },
      withheld: {
        "in a stop: it goes on waiting, and may be asked for after the next start": async ({
          waitForQuota,
          open,
          stop,
        }) => {
          await waitForQuota(run);
          const control = await open();
          await stop();
          const answer = await control.retryQuota({ run });
          const again = await (await open()).retryQuota({ run });
          assert.equal(again.kind, "accepted");
          return answer;
        },
      },
    },
  },
);

const fromTheLoosest: readonly Level[] = ["free", "suspended", "interrupted", "ended"];

/** `levels`: the one that holds for each run. `needs`: the open one of each run that started, or null. `waits`: the ones without quota. `finals`: the ones that are over. */
export function runControlStandIn(): RunControl & {
  isStopping: boolean;
  readonly levels: Map<string, LevelOrder>;
  readonly needs: Map<string, string | null>;
  readonly waits: Set<string>;
  readonly finals: Map<string, Final>;
} {
  /** Each need, with the allocation that it got. */
  const provided = new Set<string>();
  return {
    isStopping: false,
    levels: new Map(),
    needs: new Map(),
    waits: new Set(),
    finals: new Map(),
    async setLevel({ run, version, level }) {
      const final = this.finals.get(run);
      if (final) return final;
      const current = this.levels.get(run) ?? { version: 0, level: "free" };
      if (current.level === "ended" || version <= current.version) return { kind: "not-newer" };
      const isStricter = fromTheLoosest.indexOf(level) > fromTheLoosest.indexOf(current.level);
      if (this.isStopping && !isStricter) return { kind: "withheld" };
      this.levels.set(run, { version, level });
      return { kind: "set" };
    },
    async provideEnvironment({ run, need, allocation }) {
      const open = this.needs.get(run);
      if (open === undefined) throw new Error(`the run ${run} never started`);
      const pair = JSON.stringify([run, need, allocation]);
      if (provided.has(pair)) return { kind: "taken" };
      if (open !== need) return { kind: "not-needed" };
      const isOver = this.levels.get(run)?.level === "ended";
      if (!isOver && this.isStopping) return { kind: "withheld" };
      this.needs.set(run, null);
      if (isOver) return { kind: "not-needed" };
      provided.add(pair);
      return { kind: "taken" };
    },
    async retryQuota({ run }) {
      const final = this.finals.get(run);
      if (final) return final;
      if (!this.needs.has(run)) throw new Error(`the run ${run} never started`);
      if (!this.waits.has(run) || this.levels.get(run)?.level === "ended")
        return { kind: "not-waiting" };
      if (this.isStopping) return { kind: "withheld" };
      this.waits.clear();
      return { kind: "accepted" };
    },
  };
}
