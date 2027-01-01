import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { PullRequestIntegration } from "../src/api/pull-request-integration.ts";
import type { Integration } from "../src/api/types.ts";

/**
 * What the provider shows of a pull request. `merged`: the target has it. `merged-elsewhere`: into `release/2.x`. `without-commit`: merged, and the
 * provider does not say which commit it is. `hidden`: it does not show it.
 */
export type Shown = "open" | "closed" | "merged" | "merged-elsewhere" | "without-commit" | "hidden";

/** Units that go on, and have no pull request. Nobody reads any, but for who asks. */
export type PullRequestIntegrationSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<PullRequestIntegration>;
  /** A hundred. */
  units: readonly string[];
  /** From now on, it is so. The first time, it is opened. */
  show: (unit: string, now: Shown) => Promise<void>;
  /** The Work is over. */
  end: (unit: string) => Promise<void>;
  /** One more cycle began, and read nothing. */
  nextCycle: () => Promise<void>;
  /** How many pull requests were asked for in the provider. */
  readings: () => number;
};

const elsewhere = { kind: "integrated-elsewhere", branch: "release/2.x" } as const;

async function read(integration: PullRequestIntegration, units: readonly string[]) {
  const answer = await integration.read({ units });
  assert.deepEqual(
    answer.units.map(({ unit }) => unit),
    [...units],
  );
  return { answer, all: answer.units.map(({ integration: each }) => each) };
}

export const pullRequestIntegrationContractTests = contractTests<
  PullRequestIntegration,
  PullRequestIntegrationSetup
>("pull-request-integration", "provided", {
  read: {
    read: {
      "each one as it is, in the same call; only another cycle says that the target does not have it":
        async ({ open, units, show, nextCycle }) => {
          const shown = [
            "open",
            "closed",
            "merged",
            "merged-elsewhere",
            "without-commit",
            "hidden",
          ] as const;
          const [without, ...others] = units.slice(0, shown.length + 1) as [string, ...string[]];
          for (const [index, unit] of others.entries()) await show(unit, shown[index]!);
          const expected = (outcome: Integration): Integration[] => [
            { kind: "no-pull-request" },
            { kind: "open" },
            { kind: "closed" },
            { kind: "integrated" },
            outcome,
            { kind: "undetermined" },
            { kind: "inconclusive" },
          ];
          const integration = await open();
          const { all: first } = await read(integration, [without, ...others]);
          assert.deepEqual(first, expected({ kind: "undetermined" }));
          await nextCycle();
          const { answer, all } = await read(integration, [without, ...others]);
          assert.deepEqual(all, expected(elsewhere));
          return answer;
        },
      "a hundred units, and only one with a pull request: one reading": async (setup) => {
        const { open, units, show, readings } = setup;
        await show(units[41]!, "open");
        const { answer, all } = await read(await open(), units);
        assert.lengthOf(all, 100);
        for (const [index, { kind }] of all.entries())
          assert.equal(kind, index === 41 ? "open" : "no-pull-request");
        assert.equal(readings(), 1);
        return answer;
      },
      "open or closed is of now, and not of the last reading": async (setup) => {
        const { open, show, readings } = setup;
        const [unit] = setup.units as [string];
        const integration = await open();
        for (const now of ["open", "closed", "open"] as const) {
          await show(unit, now);
          assert.deepEqual((await read(integration, [unit])).all, [{ kind: now }]);
        }
        assert.equal(readings(), 3);
        await show(unit, "hidden");
        const { answer, all } = await read(integration, [unit]);
        assert.deepEqual(all, [{ kind: "inconclusive" }]);
        return answer;
      },
      "what is determined stays, also after a restart, and the provider is not asked again": async (
        setup,
      ) => {
        const { open, show, nextCycle, readings } = setup;
        const units = setup.units.slice(0, 2) as [string, string];
        await show(units[0], "merged");
        await show(units[1], "merged-elsewhere");
        const integration = await open();
        await read(integration, units);
        await nextCycle();
        const expected = [{ kind: "integrated" }, elsewhere];
        assert.deepEqual((await read(integration, units)).all, expected);
        const before = readings();
        for (const unit of units) await show(unit, "hidden");
        const { answer, all } = await read(await open(), units);
        assert.deepEqual(all, expected);
        assert.equal(readings(), before);
        return answer;
      },
      "a unit that ended is read too": async (setup) => {
        const { open, show, end } = setup;
        const [unit] = setup.units as [string];
        await show(unit, "open");
        const integration = await open();
        await read(integration, [unit]);
        await end(unit);
        await show(unit, "merged");
        const { answer, all } = await read(integration, [unit]);
        assert.deepEqual(all, [{ kind: "integrated" }]);
        return answer;
      },
    },
  },
});

export type PullRequestIntegrationControls = {
  /** What each unit that was registered answers from now on. */
  readonly kept: Map<string, Integration>;
  /** How many pull requests were asked for in the provider. */
  readings: number;
};

export function pullRequestIntegrationStandIn(): PullRequestIntegration &
  PullRequestIntegrationControls {
  const fromRecords = new Set(["no-pull-request", "integrated", "integrated-elsewhere"]);
  const standIn: PullRequestIntegration & PullRequestIntegrationControls = {
    kept: new Map(),
    readings: 0,
    async read({ units }) {
      const all = units.map((unit) => {
        const integration = standIn.kept.get(unit);
        if (!integration) throw new Error(`the unit ${unit} does not exist`);
        if (!fromRecords.has(integration.kind)) standIn.readings += 1;
        return { unit, integration };
      });
      return { kind: "read", units: all };
    },
  };
  return standIn;
}
