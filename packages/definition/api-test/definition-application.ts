import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { DefinitionApplication } from "../src/api/definition-application.ts";
import type { DefinitionVersion } from "../src/api/types.ts";

type Check = Awaited<ReturnType<DefinitionApplication["check"]>>;
/** What has to be said of a commit. */
export type Expected = { readonly check: Check };

/**
 * `next`: serves, and another version is applied; it is the tip of the branch. `wrong`: has two errors, and another version is applied.
 * `damaged`: is not applied anymore, and its kept copy lost a byte. `missing`: the source does not have it. `undecided`: a module could
 * not tell. `not-configured` and `stopping`: of the Installation.
 */
export type Situation =
  | "next"
  | "wrong"
  | "damaged"
  | "missing"
  | "undecided"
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
});

/** `tip`: the commit of `check` without one. `expected`: what is said of each commit. `applied`: the last one. */
export function definitionApplicationStandIn(): DefinitionApplication & {
  tip: string;
  readonly expected: Map<string, Expected>;
  applied: DefinitionVersion | null;
} {
  const isIncomplete = (commit: string) => !/^[0-9a-f]{40}$/.test(commit);
  const expected = new Map<string, Expected>();
  const find = (commit: string): Expected => {
    const found = expected.get(commit);
    if (!found) throw new Error(`the test did not say what is expected of ${commit}`);
    return found;
  };
  return {
    tip: "",
    expected,
    applied: null,
    async check({ commit: asked }) {
      const commit = asked ?? this.tip;
      if (isIncomplete(commit)) return { kind: "incomplete-commit" };
      const { check, ...rest } = find(commit);
      // A copy is only repaired once.
      if ("repaired" in check) {
        expected.set(commit, { ...rest, check: { ...check, repaired: false } });
      }
      return check;
    },
  };
}
