import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { WorkUnits } from "../src/api/work-units.ts";

type Request = Parameters<WorkUnits["register"]>[0];
/** Of the targets of a Definition, what decides the answers. */
type Targets = {
  readonly [name: string]: { readonly repository: string; readonly branchPrefix: string };
};

export type WorkUnitsSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<WorkUnits>;
  /** Keeps a version of the Definition with these targets. */
  define: (version: string, targets: Targets) => void;
  /** Makes a kept version the applied one. */
  apply: (version: string) => void;
  /** Damages the kept copy of the version. */
  damage: (version: string) => void;
  repair: (version: string) => void;
  /** When the unit ended. null: it did not. */
  endOf: (unit: string) => string | null;
};

const [first, second] = ["1", "2"].map(
  (digit) => `acme/factory-definition@${digit.repeat(40)}`,
) as [string, string];
const app = { repository: "acme/app", branchPrefix: "factory/" };
const site = { repository: "acme/site", branchPrefix: "factory/" };
const w1: Request = {
  unit: "9f3a1c2e-5b7d-4c1e-8a90-1d2e3f4a5b6c",
  definition: first,
  target: "app",
  ticketSlug: "42",
  footer: "Refs #42",
};
/** Another Work, with the same first 8 characters. */
const twin: Request = { ...w1, unit: "9f3a1c2e-0000-4000-8000-000000000000" };
const registered = { kind: "registered", branch: "factory/42-9f3a1c2e" } as const;

async function opened({ open, define }: WorkUnitsSetup): Promise<WorkUnits> {
  define(first, { app, site });
  return await open();
}

/** The refusal of `request`, whose reason says `what`. */
async function refused(setup: WorkUnitsSetup, request: Request, what: string) {
  const answer = await (await opened(setup)).register(request);
  assert(answer.kind === "invalid");
  assert.include(answer.reason, what);
  return answer;
}

export const workUnitsContractTests = contractTests<WorkUnits, WorkUnitsSetup>(
  "work-units",
  "provided",
  {
    register: {
      registered: {
        "the branch comes from the cited version, and not from the applied one": async (setup) => {
          const units = await opened(setup);
          setup.define(second, { app: { ...app, branchPrefix: "bot/" } });
          setup.apply(second);
          const answer = await units.register(w1);
          assert.deepEqual(answer, registered);
          return answer;
        },
        "the prefix of the target, and a unit of 8 characters": async ({ open, define }) => {
          define(first, { app: { ...app, branchPrefix: "bot/" } });
          const answer = await (await open()).register({ ...w1, unit: "9f3a1c2e" });
          assert.deepEqual(answer, { kind: "registered", branch: "bot/42-9f3a1c2e" });
          return answer;
        },
        "the same name in another repository": async (setup) => {
          const units = await opened(setup);
          await units.register(w1);
          const answer = await units.register({ ...twin, target: "site" });
          assert.deepEqual(answer, registered);
          return answer;
        },
        "repeated after a restart, another applied version and a damaged copy": async (setup) => {
          await (await opened(setup)).register(w1);
          setup.define(second, { app: { ...app, branchPrefix: "bot/" } });
          setup.apply(second);
          setup.damage(first);
          const answer = await (await setup.open()).register(w1);
          assert.deepEqual(answer, registered);
          return answer;
        },
        "the same content, twice at the same time": async (setup) => {
          const units = await opened(setup);
          const [one, other] = await Promise.all([units.register(w1), units.register(w1)]);
          assert.deepEqual(one, registered);
          assert.deepEqual(other, registered);
          return other;
        },
      },
      conflict: {
        "another content, field by field, and the first one stays": async (setup) => {
          const units = await opened(setup);
          setup.define(second, { app, site });
          await units.register(w1);
          for (const change of [{ definition: second }, { target: "site" }, { ticketSlug: "43" }]) {
            assert.deepEqual(await units.register({ ...w1, ...change }), { kind: "conflict" });
          }
          const answer = await units.register({ ...w1, footer: "Refs #43" });
          assert.deepEqual(await units.register(w1), registered);
          return answer;
        },
      },
      "name-taken": {
        "another unit, also when the team writes the repository in another case": async (setup) => {
          const units = await opened(setup);
          setup.define(second, { app: { ...app, repository: "acme/App" } });
          await units.register(w1);
          assert.deepEqual(await units.register(twin), { kind: "name-taken" });
          const answer = await units.register({ ...twin, definition: second });
          // Nothing was recorded of it.
          const other = await units.register({ ...twin, ticketSlug: "43" });
          assert.deepEqual(other, { kind: "registered", branch: "factory/43-9f3a1c2e" });
          return answer;
        },
        "two units at the same time, and only one gets the name": async (setup) => {
          const units = await opened(setup);
          const [one, other] = await Promise.all([units.register(w1), units.register(twin)]);
          assert.deepEqual(one, registered);
          return other;
        },
      },
      invalid: {
        "a `ticketSlug` with `_`": (setup) => refused(setup, { ...w1, ticketSlug: "a_b" }, "a_b"),
        "an empty `ticketSlug`": (setup) => refused(setup, { ...w1, ticketSlug: "" }, '""'),
        "a unit with `~`": (setup) => refused(setup, { ...w1, unit: "9f3a1c2~" }, "9f3a1c2~"),
        "a unit of 7 characters": (setup) => refused(setup, { ...w1, unit: "9f3a1c2" }, "9f3a1c2"),
        "a target that the version does not have": (setup) =>
          refused(setup, { ...w1, target: "docs" }, "docs"),
      },
      "definition-unreadable": {
        "nothing is recorded, and the same request registers after the repair": async (setup) => {
          const units = await opened(setup);
          setup.damage(first);
          await units.register(w1);
          const answer = await units.register(twin);
          setup.repair(first);
          // Of the first one, neither the name nor the content was recorded.
          assert.deepEqual(await units.register(twin), registered);
          assert.deepEqual(await units.register({ ...w1, target: "site" }), registered);
          return answer;
        },
      },
    },
    end: {
      recorded: {
        "repeated with another instant, after a restart, the first one stays": async (setup) => {
          const units = await opened(setup);
          await units.register(w1);
          assert.isNull(setup.endOf(w1.unit));
          await units.end({ unit: w1.unit, endedAt: "2026-12-26T10:00:00.000Z" });
          const again = await setup.open();
          const answer = await again.end({ unit: w1.unit, endedAt: "2026-12-26T11:00:00.000Z" });
          assert.equal(setup.endOf(w1.unit), "2026-12-26T10:00:00.000Z");
          return answer;
        },
        "a unit that nobody registered is a defect, and throws": async (setup) => {
          const units = await opened(setup);
          await units.register(w1);
          const endedAt = "2026-12-26T10:00:00.000Z";
          const unknown = units.end({ unit: twin.unit, endedAt }).catch((error: unknown) => error);
          assert.instanceOf(await unknown, Error);
          return await units.end({ unit: w1.unit, endedAt });
        },
      },
    },
  },
);

/** `define`: a version, with the targets of a Definition. `damage`: from then on, its copy is unreadable. To take a name, register
 *  another unit that starts by the same 8 characters. `endOf`: what `end` recorded. */
export function workUnitsStandIn(): WorkUnits & {
  define(version: string, targets: Targets): void;
  damage(version: string): void;
  repair(version: string): void;
  endOf(unit: string): string | null;
} {
  const versions = new Map<string, Targets>();
  const damaged = new Set<string>();
  type Unit = { readonly asked: string; readonly name: string; readonly branch: string };
  const units = new Map<string, Unit & { endedAt: string | null }>();

  function find(unit: string) {
    const found = units.get(unit);
    if (found === undefined) throw new Error(`the test did not register ${unit}`);
    return found;
  }

  return {
    define: (version, targets) => void versions.set(version, targets),
    damage: (version) => void damaged.add(version),
    repair: (version) => void damaged.delete(version),
    endOf: (unit) => find(unit).endedAt,
    async register({ unit, definition, target, ticketSlug, footer }) {
      const targets = versions.get(definition);
      if (targets === undefined) throw new Error(`the test did not define ${definition}`);
      const asked = JSON.stringify([definition, target, ticketSlug, footer]);
      const known = units.get(unit);
      if (known?.asked === asked) return { kind: "registered", branch: known.branch };
      if (known) return { kind: "conflict" };
      if (damaged.has(definition)) return { kind: "definition-unreadable" };
      const found = targets[target];
      if (!found) return { kind: "invalid", reason: `target ${target}` };
      const wrong = [ticketSlug, unit.padEnd(8, "?")].find((text) => !/^[A-Za-z0-9-]+$/.test(text));
      if (wrong !== undefined) return { kind: "invalid", reason: `the form of "${wrong}"` };
      const branch = `${found.branchPrefix}${ticketSlug}-${unit.slice(0, 8)}`;
      const name = `${found.repository.toLowerCase()} ${branch}`;
      if (units.values().some((other) => other.name === name)) return { kind: "name-taken" };
      units.set(unit, { asked, name, branch, endedAt: null });
      return { kind: "registered", branch };
    },
    async end({ unit, endedAt }) {
      find(unit).endedAt ??= endedAt;
      return { kind: "recorded" };
    },
  };
}
