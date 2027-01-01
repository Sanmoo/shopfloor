import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ChangeActs } from "../src/api/change-acts.ts";

type Request<Act extends keyof ChangeActs> = Parameters<ChangeActs[Act]>[0];
type Answer<Act extends keyof ChangeActs> = Awaited<ReturnType<ChangeActs[Act]>>;

/** A unit whose agent left work at risk, and nothing is on GitHub yet. Each of `lose`, `refuse` and `merge` is of a case of its own. */
export type ChangeActsSetup = {
  /** Again over the same records, as after a restart. `cli`: without a Controller. */
  open: (mode: "controller" | "cli") => Promise<ChangeActs>;
  unit: string;
  /** The one that is open, in a sandbox that still does not give the work. */
  episode: string;
  /** Before `open`: the run of the episode goes on. It is over without this. */
  goOn: () => Promise<void>;
  /** Before `open`: the work was saved, and the episode is over. */
  close: () => Promise<void>;
  /** From now on, the sandbox gives the work. Only the first case asks for it. */
  repair: () => Promise<void>;
  /** When the last try ended. null: the episode is closed. */
  lastTriedAt: () => Promise<string | null>;
  /** Before `open`: a pull request left, nobody knows whether it arrived, and the calendar is over. It is not there. Answers the effect. */
  lose: () => Promise<string>;
  /** Before `open`: the Factory does not write the comment of the pull request any more. Answers the effect. */
  refuse: (why: "comment-refused" | "comment-no-answer") => Promise<string>;
  /** Before `open`: somebody merged the pull request, and GitHub does not say which commit it is. Answers the effect. */
  merge: () => Promise<string>;
  /** When the last reading ended. null: it has an outcome. */
  lastCheckedAt: (effect: string) => Promise<string | null>;
  /** How many things left for GitHub. */
  sent: () => number;
  /** All that is due now is done. */
  settle: () => Promise<void>;
  /** The same, and what is due in the next minute. */
  later: () => Promise<void>;
  /** The Installation is restored from a copy: the commands of before do not count any more. */
  restore: () => void;
};

const command = { id: "1-c1", author: "ana" };
const other = { id: "1-c2", author: "ana" };

const preserve = (
  acts: ChangeActs,
  { unit, episode }: ChangeActsSetup,
  more: Partial<Request<"preserveAgain">> = {},
) => acts.preserveAgain({ command, unit, episode, ...more });
/** It is still at risk, and nobody tried since. */
async function untouched<A>(
  { lastTriedAt, settle }: ChangeActsSetup,
  ask: () => Promise<A>,
): Promise<A> {
  const before = await lastTriedAt();
  const answer = await ask();
  await settle();
  assert.equal(await lastTriedAt(), before);
  return answer;
}

/** One reading of it, which is over, and nothing leaves. Answers whether it has an outcome now. */
async function checkedOnce(setup: ChangeActsSetup, effect: string) {
  const { open, unit, settle, sent, lastCheckedAt } = setup;
  const [before, left] = [await lastCheckedAt(effect), sent()];
  const answer = await (await open("controller")).checkAgain({ command, unit, effect });
  await settle();
  const after = await lastCheckedAt(effect);
  assert.notEqual(after, before);
  assert.equal(sent(), left);
  return { answer, isOver: after === null };
}

export const changeActsContractTests = contractTests<ChangeActs, ChangeActsSetup>(
  "change-acts",
  "provided",
  {
    preserveAgain: {
      accepted: {
        "without a Controller: the work comes in the next start, and the episode is over": async (
          setup,
        ) => {
          const { open, repair, settle, lastTriedAt } = setup;
          await repair();
          const acts = await open("cli");
          const answer = await untouched(setup, () => preserve(acts, setup));
          await open("controller");
          await settle();
          assert.isNull(await lastTriedAt());
          return answer;
        },
        "the work does not come: the time of the last try changes, and the episode goes on": async (
          setup,
        ) => {
          const { open, settle, lastTriedAt } = setup;
          const before = await lastTriedAt();
          const answer = await preserve(await open("controller"), setup);
          await settle();
          const after = await lastTriedAt();
          assert(before && after && after > before);
          return answer;
        },
        "the same command twice at once, and again after a restart: one try": async (setup) => {
          const { open, settle } = setup;
          const acts = await open("controller");
          const ask = () => preserve(acts, setup);
          const both: Answer<"preserveAgain">[] = await Promise.all([ask(), ask()]);
          assert.deepEqual(both, [{ kind: "accepted" }, { kind: "accepted" }]);
          await settle();
          const again = await open("controller");
          return await untouched(setup, () => preserve(again, setup));
        },
      },
      "already-closed": {
        "the work was saved": async (setup) => {
          await setup.close();
          return await preserve(await setup.open("controller"), setup);
        },
      },
      "run-still-open": {
        "only Execution may ask": async (setup) => {
          await setup.goOn();
          const acts = await setup.open("controller");
          return await untouched(setup, () => preserve(acts, setup));
        },
      },
      "unknown-episode": {
        "nobody ever opened it, or it is of another unit": async (setup) => {
          const acts = await setup.open("controller");
          return await untouched(setup, async () => {
            const answer = await preserve(acts, setup, { unit: "another-unit" });
            assert.equal(answer.kind, "unknown-episode");
            return await preserve(acts, setup, { command: other, episode: "none" });
          });
        },
      },
      conflict: {
        "the command was of another episode": async (setup) => {
          const acts = await setup.open("controller");
          return await untouched(setup, async () => {
            await preserve(acts, setup, { episode: "none" });
            return await preserve(acts, setup);
          });
        },
      },
      "stale-epoch": {
        "a command of before the restoration, also again": async (setup) => {
          const acts = await setup.open("controller");
          setup.restore();
          return await untouched(setup, async () => {
            await preserve(acts, setup);
            return await preserve(acts, setup);
          });
        },
      },
    },
    checkAgain: {
      accepted: {
        "a pull request that is not there: one reading, and the unit has no pull request": async (
          setup,
        ) => {
          const { answer, isOver } = await checkedOnce(setup, await setup.lose());
          assert(isOver);
          return answer;
        },
        "a merge, and GitHub still does not say which commit it is: one reading": async (setup) => {
          const { answer, isOver } = await checkedOnce(setup, await setup.merge());
          assert(!isOver);
          return answer;
        },
        "a comment that GitHub refused: it is written": async (setup) => {
          const { open, unit, refuse, later, sent, lastCheckedAt } = setup;
          const effect = await refuse("comment-refused");
          const before = sent();
          const answer = await (await open("controller")).checkAgain({ command, unit, effect });
          await later();
          assert.equal(sent(), before + 1);
          assert.isNull(await lastCheckedAt(effect));
          return answer;
        },
        "a comment whose answer never came: it is written again only after more than one reading without it":
          async (setup) => {
            const effect = await setup.refuse("comment-no-answer");
            const before = setup.sent();
            const { answer, isOver } = await checkedOnce(setup, effect);
            assert(!isOver);
            await setup.later();
            assert.equal(setup.sent(), before + 1);
            return answer;
          },
        "the same command twice at once, and again after a restart: one reading": async (setup) => {
          const { open, unit, merge, settle, lastCheckedAt } = setup;
          const effect = await merge();
          const acts = await open("controller");
          const ask = () => acts.checkAgain({ command, unit, effect });
          const both: Answer<"checkAgain">[] = await Promise.all([ask(), ask()]);
          assert.deepEqual(both, [{ kind: "accepted" }, { kind: "accepted" }]);
          await settle();
          const after = await lastCheckedAt(effect);
          const again = await open("controller");
          const answer = await again.checkAgain({ command, unit, effect });
          await settle();
          assert.equal(await lastCheckedAt(effect), after);
          return answer;
        },
      },
      "already-settled": {
        "it has an outcome": async (setup) => {
          const { open, unit, lose, settle } = setup;
          const effect = await lose();
          const acts = await open("controller");
          await acts.checkAgain({ command, unit, effect });
          await settle();
          return await acts.checkAgain({ command: other, unit, effect });
        },
      },
      "unknown-effect": {
        "nobody ever sent it, or it is of another unit": async (setup) => {
          const effect = await setup.lose();
          const acts = await setup.open("controller");
          const answer = await acts.checkAgain({ command, unit: "another-unit", effect });
          assert.equal(answer.kind, "unknown-effect");
          return await acts.checkAgain({ command: other, unit: setup.unit, effect: "none" });
        },
      },
      conflict: {
        "the command was of the other act": async (setup) => {
          const { open, unit, lose, settle, lastCheckedAt } = setup;
          const effect = await lose();
          const before = await lastCheckedAt(effect);
          const acts = await open("controller");
          await preserve(acts, setup, { episode: "none" });
          const answer = await acts.checkAgain({ command, unit, effect });
          await settle();
          assert.equal(await lastCheckedAt(effect), before);
          return answer;
        },
      },
      "stale-epoch": {
        "a command of before the restoration, also again": async (setup) => {
          const { open, unit, lose, settle, lastCheckedAt, restore } = setup;
          const effect = await lose();
          const before = await lastCheckedAt(effect);
          const acts = await open("controller");
          restore();
          await acts.checkAgain({ command, unit, effect });
          const answer = await acts.checkAgain({ command, unit, effect });
          await settle();
          assert.equal(await lastCheckedAt(effect), before);
          return answer;
        },
      },
    },
  },
);

export type ChangeActsControls = {
  /** The ones that exist, by the identity. */
  readonly episodes: Map<
    string,
    { readonly unit: string; readonly state: "open" | "closed" | "run-still-open" }
  >;
  readonly effects: Map<string, { readonly unit: string; readonly state: "pending" | "settled" }>;
  /** What each command that was accepted asks for, in order: an episode or an effect. The test says, in the situation of the change, what came of it. */
  readonly asked: string[];
  epoch: number;
};

export function changeActsStandIn(): ChangeActs & ChangeActsControls {
  const episodes: ChangeActsControls["episodes"] = new Map();
  const effects: ChangeActsControls["effects"] = new Map();
  const asked: string[] = [];
  const answers = new Map<string, { readonly input: string; readonly answer: { kind: string } }>();
  const controls = { episodes, effects, asked, epoch: 1 };
  function obey<A extends { kind: string }>(id: string, input: string[], answerNow: () => A) {
    const known = answers.get(id);
    if (known)
      return known.input === input.join() ? (known.answer as A) : ({ kind: "conflict" } as const);
    const isStale = Number.parseInt(id, 10) < controls.epoch;
    const answer = isStale ? ({ kind: "stale-epoch" } as const) : answerNow();
    answers.set(id, { input: input.join(), answer });
    if (answer.kind === "accepted") asked.push(input.at(-1)!);
    return answer;
  }
  const states = { open: "accepted", closed: "already-closed" } as const;
  return Object.assign(controls, {
    preserveAgain: async ({ command: { id }, unit, episode }: Request<"preserveAgain">) =>
      obey(id, ["preserveAgain", unit, episode], () => {
        const known = episodes.get(episode);
        if (known?.unit !== unit) return { kind: "unknown-episode" } as const;
        const { state } = known;
        return { kind: state === "run-still-open" ? state : states[state] } as const;
      }),
    checkAgain: async ({ command: { id }, unit, effect }: Request<"checkAgain">) =>
      obey(id, ["checkAgain", unit, effect], () => {
        const known = effects.get(effect);
        if (known?.unit !== unit) return { kind: "unknown-effect" } as const;
        return { kind: known.state === "pending" ? "accepted" : "already-settled" } as const;
      }),
  });
}
