import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { KnownReadiness, ReadinessSituation } from "../src/api/readiness-situation.ts";
import type { Integration } from "../src/api/types.ts";

/** W1: its pull request is open, and the comment says all that there is to say. */
export const sampleReadiness = (other: Partial<KnownReadiness> = {}): KnownReadiness => ({
  state: "open",
  integration: { kind: "open" },
  comment: { state: "current", cause: null },
  ...other,
});

/** Two units are registered, and nobody worked for them. */
export type ReadinessSituationSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<ReadinessSituation>;
  unit: string;
  other: string;
  damage: (unit: string) => Promise<void>;
  /** The pull request of `unit` is open. */
  publish: () => Promise<void>;
  /** Somebody merged it, and this is what the Factory knows of where. */
  merge: (known: Merged) => Promise<void>;
  /** What became of the comment of that pull request: it says all that there is to say, or somebody deleted it. */
  comment: (known: "current" | "blocked") => Promise<void>;
};

const merged = [
  { kind: "undetermined" },
  { kind: "integrated" },
  { kind: "integrated-elsewhere", branch: "release/2.x" },
] as const satisfies readonly Integration[];
export type Merged = (typeof merged)[number];

async function withoutPullRequest({ open }: ReadinessSituationSetup, unit: string) {
  const answer = await (await open()).read({ unit });
  assert.deepEqual(answer, {
    kind: "known",
    state: "none",
    integration: { kind: "no-pull-request" },
    comment: { state: "none", cause: null },
  });
  return answer;
}

export const readinessSituationContractTests = contractTests<
  ReadinessSituation,
  ReadinessSituationSetup
>("readiness-situation", "provided", {
  read: {
    known: {
      "there is no pull request": (setup) => withoutPullRequest(setup, setup.unit),
      "it is open, and the comment is to be written, is there, or was deleted": async (setup) => {
        const { unit } = setup;
        await setup.publish();
        const waiting = sampleReadiness({ comment: { state: "waiting", cause: null } });
        assert.deepEqual(await (await setup.open()).read({ unit }), { kind: "known", ...waiting });
        await setup.comment("current");
        const answer = await (await setup.open()).read({ unit });
        assert.deepEqual(answer, { kind: "known", ...sampleReadiness() });
        await setup.comment("blocked");
        const cause = { code: "comment-removed", text: "o comentário foi apagado" };
        const blocked = sampleReadiness({ comment: { state: "blocked", cause } });
        assert.deepEqual(await (await setup.open()).read({ unit }), { kind: "known", ...blocked });
        await withoutPullRequest(setup, setup.other);
        return answer;
      },
      "somebody merged it: nobody knows where yet, in the target, or in another branch": async (
        setup,
      ) => {
        const answers = [];
        await setup.publish();
        for (const integration of merged) {
          await setup.merge(integration);
          const answer = await (await setup.open()).read({ unit: setup.unit });
          const comment = { state: "waiting", cause: null } as const;
          assert.deepEqual(answer, { kind: "known", state: "integrated", integration, comment });
          answers.push(answer);
        }
        return answers.at(-1)!;
      },
    },
    "unknown-unit": {
      "nobody registered it": async ({ open }) =>
        await (await open()).read({ unit: "0c1d2e3f-0000-4000-8000-000000000000" }),
    },
    unreadable: {
      "its record is damaged, and the other one answers as before": async (setup) => {
        await setup.damage(setup.unit);
        await withoutPullRequest(setup, setup.other);
        return await (await setup.open()).read({ unit: setup.unit });
      },
    },
  },
});

/** `kept`: what each unit answers from now on, as `sampleReadiness`. */
export function readinessSituationStandIn(): ReadinessSituation & {
  readonly kept: Map<string, KnownReadiness | "unreadable">;
} {
  const kept = new Map<string, KnownReadiness | "unreadable">();
  return {
    kept,
    async read({ unit }) {
      const found = kept.get(unit);
      if (!found) return { kind: "unknown-unit" };
      return found === "unreadable" ? { kind: found } : { kind: "known", ...found };
    },
  };
}
