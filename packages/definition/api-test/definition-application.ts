import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { Command, DefinitionApplication } from "../src/api/definition-application.ts";
import type { DefinitionVersion } from "../src/api/types.ts";

type Check = Awaited<ReturnType<DefinitionApplication["check"]>>;
type Apply = Awaited<ReturnType<DefinitionApplication["apply"]>>;
/** What has to be said of a commit. */
export type Expected = { readonly check?: Check; readonly apply?: Apply };

/**
 * `first`: serves, and nothing is applied. `next`: serves, and another version is applied; it is the tip of the branch. `wrong`: has two errors, and another version is applied.
 * `applied`: is the applied one. `broken`: the same, and its kept copy lost a byte. `damaged`: is not applied anymore, and its kept copy
 * lost a byte. `missing`: the source does not have it. `undecided`: a module could not tell. `bound`, `promoted` and `reconfigured`: serves,
 * and at the end of the validation a unit begins with the version applied then, another one is applied, or the reserved references change.
 * `not-configured` and `stopping`: of the Installation.
 */
export type Situation =
  | "first"
  | "next"
  | "wrong"
  | "applied"
  | "broken"
  | "damaged"
  | "missing"
  | "undecided"
  | "bound"
  | "promoted"
  | "reconfigured"
  | "not-configured"
  | "stopping";

export type DefinitionApplicationSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<DefinitionApplication>;
  /** Brings the situation about, and answers a commit with what has to be said of it. */
  prepare: (situation: Situation) => Promise<Expected & { readonly commit: string }>;
  /** The version applied now, by a read. */
  applied: () => Promise<DefinitionVersion | null>;
};

const command: Command = { id: "1-6a3f0c52-0d3b-4d0e-9f57-3c1f2f0a7b11", author: "ops" };
const another: Command = { id: "1-b1c7de90-58a4-4c39-8a55-91d0c7c5e222", author: "ana" };
const old: Command = { id: "0-c92e4f1a-7b06-4a7e-b8a3-20d6e1f4a333", author: "ops" };

/** `check` says of the commit what it has to say, twice, and applies nothing. */
async function checked(
  { open, prepare, applied }: DefinitionApplicationSetup,
  situation: Situation,
): Promise<Check> {
  const { commit, check: expected } = await prepare(situation);
  const before = await applied();
  const application = await open();
  const answer = await application.check({ commit });
  assert.deepEqual(answer, expected);
  assert.deepEqual(await application.check({ commit }), answer);
  assert.equal(await applied(), before);
  return answer;
}

/** `apply` answers what it has to, also when it is repeated, and applies nothing. */
async function notApplied(
  { open, prepare, applied }: DefinitionApplicationSetup,
  situation: Situation,
): Promise<Apply> {
  const { commit, apply: expected } = await prepare(situation);
  const before = await applied();
  const application = await open();
  const answer = await application.apply({ command, commit });
  assert.deepEqual(answer, expected);
  assert.deepEqual(await application.apply({ command, commit }), answer);
  assert.equal(await applied(), before);
  return answer;
}

/** The same, and the identity is still free: with it, another commit is applied. */
async function notKept(setup: DefinitionApplicationSetup, situation: Situation): Promise<Apply> {
  const answer = await notApplied(setup, situation);
  const { commit, apply: expected } = await setup.prepare("next");
  assert.deepEqual(await (await setup.open()).apply({ command, commit }), expected);
  return answer;
}

/** What was validated changes before it enters. The answer is kept: the team has to check again. */
async function superseded(
  setup: DefinitionApplicationSetup,
  situation: "bound" | "promoted" | "reconfigured",
): Promise<Apply> {
  const { commit, apply: expected } = await setup.prepare(situation);
  const application = await setup.open();
  const answer = await application.apply({ command, commit });
  assert.deepEqual(answer, expected);
  assert.deepEqual(await application.apply({ command, commit }), answer);
  assert.isFalse((await setup.applied())?.endsWith(commit));
  return answer;
}

export const definitionApplicationContractTests = contractTests<
  DefinitionApplication,
  DefinitionApplicationSetup
>("definition-application", "provided", {
  check: {
    valid: {
      "a commit, with what it changes, also for what already runs": async (setup) => {
        const answer = await checked(setup, "next");
        assert(answer.kind === "valid" && answer.changes !== null);
        assert.sameMembers(
          answer.changes.map(({ reachesRunning }) => reachesRunning),
          [true, false],
        );
        return answer;
      },
      "the tip of the branch, with the commit to confirm": async ({ open, prepare }) => {
        const { check: expected } = await prepare("next");
        const answer = await (await open()).check({ commit: null });
        assert.deepEqual(answer, expected);
        return answer;
      },
      "repairs the copy of an old version, and says it once": async ({ open, prepare }) => {
        const { commit, check: expected } = await prepare("damaged");
        const application = await open();
        const answer = await application.check({ commit });
        assert(answer.kind === "valid" && answer.repaired);
        assert.deepEqual(answer, expected);
        assert.deepEqual(await application.check({ commit }), { ...answer, repaired: false });
        return answer;
      },
    },
    refused: {
      "every error at once": async (setup) => {
        const answer = await checked(setup, "wrong");
        assert(answer.kind === "refused");
        assert.lengthOf(answer.diagnostics, 2);
        return answer;
      },
    },
    inconclusive: {
      "the source does not have the commit": (setup) => checked(setup, "missing"),
      "a module could not tell": (setup) => checked(setup, "undecided"),
    },
    "incomplete-commit": {
      "39 digits": async ({ open }) => await (await open()).check({ commit: "1".repeat(39) }),
    },
    "no-configuration": {
      "a new Installation": (setup) => checked(setup, "not-configured"),
    },
    "not-now": {
      "in a stop": (setup) => checked(setup, "stopping"),
    },
  },
  apply: {
    applied: {
      "the first one, without a base": async (setup) => {
        const { commit, apply: expected } = await setup.prepare("first");
        const answer = await (await setup.open()).apply({ command, commit });
        assert.deepEqual(answer, expected);
        assert(answer.kind === "applied" && answer.base === null && answer.changes === null);
        assert.equal(await setup.applied(), answer.version);
        return answer;
      },
      "another one, with its base and what changed": async (setup) => {
        const { commit, apply: expected } = await setup.prepare("next");
        const base = await setup.applied();
        const answer = await (await setup.open()).apply({ command, commit });
        assert.deepEqual(answer, expected);
        assert(answer.kind === "applied" && answer.base === base && answer.changes?.length === 2);
        assert.equal(await setup.applied(), answer.version);
        return answer;
      },
      "the same identity, after a restart, whatever is applied now": async (setup) => {
        const first = await setup.prepare("first");
        const answer = await (await setup.open()).apply({ command, commit: first.commit });
        const { commit } = await setup.prepare("next");
        await (await setup.open()).apply({ command: another, commit });
        const now = await setup.applied();
        const repeated = await (await setup.open()).apply({ command, commit: first.commit });
        assert.deepEqual(repeated, answer);
        assert.equal(await setup.applied(), now);
        return answer;
      },
      "the same identity, twice at the same time": async ({ open, prepare }) => {
        const { commit } = await prepare("next");
        const application = await open();
        const [answer, repeated] = await Promise.all([
          application.apply({ command, commit }),
          application.apply({ command, commit }),
        ]);
        assert.deepEqual(repeated, answer);
        return answer;
      },
    },
    restored: {
      "the applied one, with a damaged copy": (setup) => notApplied(setup, "broken"),
    },
    "nothing-to-apply": {
      "the applied one": (setup) => notApplied(setup, "applied"),
    },
    refused: {
      "every error at once, and the applied one stays": (setup) => notApplied(setup, "wrong"),
    },
    superseded: {
      "a unit began with the version applied then": (setup) => superseded(setup, "bound"),
      "another one was applied": (setup) => superseded(setup, "promoted"),
      "the Configuration reserves another reference": (setup) => superseded(setup, "reconfigured"),
    },
    inconclusive: {
      "the source does not have the commit": (setup) => notKept(setup, "missing"),
    },
    "incomplete-commit": {
      "39 digits": async ({ open }) =>
        await (await open()).apply({ command, commit: "1".repeat(39) }),
    },
    "no-configuration": {
      "a new Installation": (setup) => notKept(setup, "not-configured"),
    },
    "not-now": {
      "in a stop": (setup) => notKept(setup, "stopping"),
    },
    conflict: {
      "the same identity with another commit": async (setup) => {
        const wrong = await setup.prepare("wrong");
        const application = await setup.open();
        await application.apply({ command, commit: wrong.commit });
        const before = await setup.applied();
        const answer = await application.apply({ command, commit: "9".repeat(40) });
        assert.equal(await setup.applied(), before);
        return answer;
      },
    },
    "stale-epoch": {
      "an identity of the Epoch 0, also when it is repeated": async (setup) => {
        const { commit } = await setup.prepare("next");
        const before = await setup.applied();
        const application = await setup.open();
        const answer = await application.apply({ command: old, commit });
        assert.deepEqual(await application.apply({ command: old, commit }), answer);
        const elsewhere = await application.apply({ command: old, commit: "9".repeat(40) });
        assert.deepEqual(elsewhere, { kind: "conflict" });
        assert.equal(await setup.applied(), before);
        return answer;
      },
    },
  },
});

/** `tip`: the commit of `check` without one. `expected`: what is said of each commit. `applied`: the last one that `apply` applied. */
export function definitionApplicationStandIn(): DefinitionApplication & {
  tip: string;
  readonly expected: Map<string, Expected>;
  applied: DefinitionVersion | null;
} {
  const isIncomplete = (commit: string) => !/^[0-9a-f]{40}$/.test(commit);
  const expected = new Map<string, Expected>();
  const kept = new Map<string, { readonly commit: string; readonly answer: Apply }>();
  function find<Act extends keyof Expected>(commit: string, act: Act): NonNullable<Expected[Act]> {
    const found = expected.get(commit)?.[act];
    if (!found) throw new Error(`the test did not say what \`${act}\` answers of ${commit}`);
    return found;
  }
  return {
    tip: "",
    expected,
    applied: null,
    async check({ commit: asked }) {
      const commit = asked ?? this.tip;
      if (isIncomplete(commit)) return { kind: "incomplete-commit" };
      const answer = find(commit, "check");
      // A copy is only repaired once.
      if ("repaired" in answer) {
        expected.set(commit, { ...expected.get(commit), check: { ...answer, repaired: false } });
      }
      return answer;
    },
    async apply({ command: { id }, commit }) {
      if (isIncomplete(commit)) return { kind: "incomplete-commit" };
      const known = kept.get(id);
      if (known) return known.commit === commit ? known.answer : { kind: "conflict" };
      const answer: Apply = id.startsWith("0-") ? { kind: "stale-epoch" } : find(commit, "apply");
      if (["inconclusive", "no-configuration", "not-now"].includes(answer.kind)) return answer;
      kept.set(id, { commit, answer });
      if (answer.kind === "applied") this.applied = answer.version;
      return answer;
    },
  };
}
