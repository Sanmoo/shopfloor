import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { PullRequestActs } from "../src/api/pull-request-acts.ts";

type Informed = Awaited<ReturnType<PullRequestActs["informWorkBlock"]>>;

/** A unit that goes on, and has no pull request yet. */
export type PullRequestActsSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<PullRequestActs>;
  unit: string;
  /** The pull request is opened. */
  publish: () => Promise<void>;
  /** The Work is over. */
  end: () => Promise<void>;
  /** Somebody merges the pull request into the target, and the Factory finds it there. */
  merge: () => Promise<void>;
  /** The comment of the pull request, as soon as it has this text. Fails if it never has it. */
  shown: (text: string) => Promise<string>;
};

async function inform({ open, unit }: PullRequestActsSetup, version: number, text: string) {
  return await (await open()).informWorkBlock({ unit, version, text });
}
async function recorded(setup: PullRequestActsSetup, version: number, text: string) {
  const answer = await inform(setup, version, text);
  assert.deepEqual(answer, { kind: "recorded" });
  return answer;
}
/** The last text that was accepted stays. */
async function refused(
  setup: PullRequestActsSetup,
  blocks: readonly (readonly [version: number, text: string])[],
): Promise<Informed> {
  const answers = [];
  for (const [version, text] of blocks) answers.push(await inform(setup, version, text));
  for (const answer of answers) assert.deepEqual(answer, answers[0]);
  await recorded(setup, 100, "**Trabalho:** segue");
  const comment = await setup.shown("**Trabalho:** segue");
  for (const [, text] of blocks) assert.notInclude(comment, text);
  return answers[0]!;
}

const longest = "é".repeat(2000);
const marker = "<!-- factory:status:k3v9x2m7q1ab w -->";

export const pullRequestActsContractTests = contractTests<PullRequestActs, PullRequestActsSetup>(
  "pull-request-acts",
  "provided",
  {
    informWorkBlock: {
      recorded: {
        "before the pull request, and then another in the place of it": async (setup) => {
          await recorded(setup, 1, "**Trabalho:** começou");
          await setup.publish();
          await setup.shown("**Trabalho:** começou");
          const answer = await recorded(setup, 5, "**Trabalho:** @ana\n\n<!-- x -->");
          const comment = await setup.shown("**Trabalho:** @ana\n\n<!-- x -->");
          assert.notInclude(comment, "começou");
          return answer;
        },
        "4 000 bytes": async (setup) => {
          await setup.publish();
          const answer = await recorded(setup, 1, longest);
          await setup.shown(longest);
          return answer;
        },
        "after the end, only one more, and only once the outcome of the merge is found out": async (
          setup,
        ) => {
          await setup.publish();
          await recorded(setup, 1, "**Trabalho:** cancelado");
          await setup.end();
          assert.deepEqual(await inform(setup, 2, "cedo"), { kind: "unit-ended" });
          await setup.merge();
          const answer = await recorded(setup, 2, "**Trabalho:** entregue");
          assert.deepEqual(await inform(setup, 3, "tarde"), { kind: "unit-ended" });
          const comment = await setup.shown("**Trabalho:** entregue");
          assert.notInclude(comment, "cancelado");
          return answer;
        },
      },
      "unit-ended": {
        "before any other refusal": async (setup) => {
          await recorded(setup, 2, "fim");
          await setup.end();
          const answer = await inform(setup, 1, marker + longest);
          await setup.publish();
          await setup.shown("fim");
          return answer;
        },
      },
      "not-newer": {
        "the same version, and an older one": async (setup) => {
          await setup.publish();
          await recorded(setup, 5, "cinco");
          return await refused(setup, [
            [5, "outro cinco"],
            [4, marker + longest],
          ]);
        },
      },
      "too-long": {
        "4 001 bytes, which are less characters": async (setup) => {
          await setup.publish();
          return await refused(setup, [
            [1, `${longest}x`],
            [2, marker + longest],
          ]);
        },
      },
      "reserved-marker": {
        "the beginning of a marker, anywhere": async (setup) => {
          await setup.publish();
          return await refused(setup, [
            [1, marker],
            [2, "a\n  <!-- factory:outro"],
          ]);
        },
      },
    },
  },
);

/** `kept`: the last block of each unit. `ended`: the units that take none. `last`: of these, the ones that still take one. */
export function pullRequestActsStandIn(): PullRequestActs & {
  readonly kept: Map<string, { readonly version: number; readonly text: string }>;
  readonly ended: Set<string>;
  readonly last: Set<string>;
} {
  const [kept, ended, last] = [new Map(), new Set<string>(), new Set<string>()];
  return {
    kept,
    ended,
    last,
    async informWorkBlock({ unit, version, text }) {
      if (ended.has(unit) && !last.has(unit)) return { kind: "unit-ended" };
      if (version <= (kept.get(unit)?.version ?? -Infinity)) return { kind: "not-newer" };
      if (Buffer.byteLength(text) > 4000) return { kind: "too-long" };
      if (text.includes("<!-- factory:")) return { kind: "reserved-marker" };
      kept.set(unit, { version, text });
      last.delete(unit);
      return { kind: "recorded" };
    },
  };
}
