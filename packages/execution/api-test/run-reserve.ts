import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { RunReserve } from "../src/api/run-reserve.ts";
import type { Final } from "../src/api/types.ts";

type Reserve = Omit<Parameters<RunReserve["set"]>[0], "run">;

export type RunReserveSetup = {
  /** Again over the same records, as after a restart: the Installation is not stopping anymore. */
  open: () => Promise<RunReserve>;
  /** The Installation begins to stop. */
  stop: () => Promise<void>;
  /** The one that holds for the run: the last one that was set, or the one of its start. */
  reserveOf: (run: string) => Promise<Reserve | undefined>;
  /** The run started, and finished so. Answers what it spent. */
  finish: (run: string, outcome: Final["outcome"]) => Promise<Final["spent"]>;
  /** In what was opened last, an agent works in a run that spent this. */
  work: (spent: Pick<Reserve, "minutes" | "costMicroUsd">) => Promise<{
    readonly run: string;
    /** Whether the reserve ended its work. When it did, answers after it stopped. */
    readonly isStopped: () => Promise<boolean>;
  }>;
};

const run = "r1";
// Version 1 is the reserve that comes with the start.
const second: Reserve = { version: 2, minutes: 60, costMicroUsd: 5_000_000 };
const third: Reserve = { version: 3, minutes: 0, costMicroUsd: 0 };

export const runReserveContractTests = contractTests<RunReserve, RunReserveSetup>(
  "run-reserve",
  "provided",
  {
    set: {
      set: {
        "for a run that nobody set before, and then zero, also after a restart": async (setup) => {
          const other = await setup.reserveOf("r2");
          const first = await (await setup.open()).set({ run, ...second });
          assert.equal(first.kind, "set");
          const reserve = await setup.open();
          assert.deepEqual(await setup.reserveOf(run), second);
          const answer = await reserve.set({ run, ...third });
          assert.deepEqual(await setup.reserveOf(run), third);
          assert.deepEqual(await setup.reserveOf("r2"), other);
          return answer;
        },
        "the version refused in a stop, after the next start": async ({ open, stop }) => {
          const reserve = await open();
          await stop();
          assert.equal((await reserve.set({ run, ...second })).kind, "withheld");
          return await (await open()).set({ run, ...second });
        },
        "above what was spent, the agent goes on; in one of the two not above, it stops": async (
          setup,
        ) => {
          const spent = { minutes: 30, costMicroUsd: 1_000_000 };
          const more = { version: 2, minutes: 31, costMicroUsd: 1_000_001 };
          const [byTime, byCost] = [{ minutes: 30 }, { costMicroUsd: 0 }];
          for (const less of [byTime, byCost]) {
            const reserve = await setup.open();
            const { run: working, isStopped } = await setup.work(spent);
            assert.equal((await reserve.set({ run: working, ...more })).kind, "set");
            assert.isFalse(await isStopped());
            const answer = await reserve.set({ run: working, ...more, ...less, version: 3 });
            assert.equal(answer.kind, "set");
            assert.isTrue(await isStopped());
          }
          return { kind: "set" };
        },
        "two at the same time: the newest holds": async ({ open, reserveOf }) => {
          const reserve = await open();
          const [newest] = await Promise.all([
            reserve.set({ run, ...third }),
            reserve.set({ run, ...second }),
          ]);
          assert.deepEqual(await reserveOf(run), third);
          return newest;
        },
      },
      final: {
        "a run that concluded, and one that ended, also in a stop: nothing changes": async (
          setup,
        ) => {
          const outcomes = [
            [run, "concluded"],
            ["r2", "ended"],
          ] as const;
          for (const [each, outcome] of outcomes) {
            const reserve = await setup.open();
            const spent = await setup.finish(each, outcome);
            const before = await setup.reserveOf(each);
            const answer = await reserve.set({ run: each, ...second });
            assert.deepEqual(answer, { kind: "final", outcome, spent });
            await setup.stop();
            assert.deepEqual(await reserve.set({ run: each, ...third }), answer);
            assert.deepEqual(await setup.reserveOf(each), before);
          }
          return await (await setup.open()).set({ run, ...third });
        },
      },
      "not-newer": {
        "the same version, also with other values and after a restart": async (setup) => {
          const reserve = await setup.open();
          await reserve.set({ run, ...second });
          const other = await reserve.set({ run, ...second, minutes: 90 });
          assert.equal(other.kind, "not-newer");
          const answer = await (await setup.open()).set({ run, ...second });
          assert.deepEqual(await setup.reserveOf(run), second);
          return answer;
        },
        "a lower version, which arrives late": async ({ open, reserveOf }) => {
          const reserve = await open();
          await reserve.set({ run, ...third });
          const answer = await reserve.set({ run, ...second });
          assert.deepEqual(await reserveOf(run), third);
          return answer;
        },
        "in a stop, what was already recorded": async ({ open, stop }) => {
          const reserve = await open();
          await reserve.set({ run, ...second });
          await stop();
          return await reserve.set({ run, ...second });
        },
      },
      invalid: {
        "a fraction or less than zero: nothing is recorded": async ({ open, reserveOf }) => {
          const reserve = await open();
          const before = await reserveOf(run);
          for (const wrong of [
            { minutes: 0.5 },
            { minutes: -1 },
            { costMicroUsd: 0.5 },
            { costMicroUsd: -1 },
          ]) {
            const answer = await reserve.set({ run, ...second, ...wrong });
            assert(answer.kind === "invalid", JSON.stringify(wrong));
            assert.isNotEmpty(answer.reason);
          }
          assert.deepEqual(await reserveOf(run), before);
          return await reserve.set({ run, ...second, minutes: -1, costMicroUsd: -1 });
        },
      },
      withheld: {
        "in a stop: nothing is recorded": async ({ open, stop, reserveOf }) => {
          const reserve = await open();
          await reserve.set({ run, ...second });
          await stop();
          const answer = await reserve.set({ run, ...third });
          assert.deepEqual(await reserveOf(run), second);
          return answer;
        },
      },
    },
  },
);

/** `reserves`: the last one that was set for each run. `working`: what each run with an agent at work spent. A reserve that is not above it takes the run out. `finals`: the ones that are over. */
export function runReserveStandIn(): RunReserve & {
  isStopping: boolean;
  readonly reserves: Map<string, Reserve>;
  readonly working: Map<string, Pick<Reserve, "minutes" | "costMicroUsd">>;
  readonly finals: Map<string, Final>;
} {
  return {
    isStopping: false,
    reserves: new Map(),
    working: new Map(),
    finals: new Map(),
    async set({ run, version, minutes, costMicroUsd }) {
      if (![minutes, costMicroUsd].every((value) => Number.isSafeInteger(value) && value >= 0))
        return { kind: "invalid", reason: "um valor não é um número inteiro, de zero para cima" };
      const final = this.finals.get(run);
      if (final) return final;
      if (version <= (this.reserves.get(run)?.version ?? 0)) return { kind: "not-newer" };
      if (this.isStopping) return { kind: "withheld" };
      this.reserves.set(run, { version, minutes, costMicroUsd });
      const spent = this.working.get(run);
      if (spent && (minutes <= spent.minutes || costMicroUsd <= spent.costMicroUsd))
        this.working.delete(run);
      return { kind: "set" };
    },
  };
}
