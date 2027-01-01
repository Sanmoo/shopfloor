import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ChangeSituation } from "../src/api/change-situation.ts";
import type { Commit } from "../src/api/types.ts";

type Known = Omit<Extract<Awaited<ReturnType<ChangeSituation["read"]>>, { kind: "known" }>, "kind">;

const commitOf = (digit: string) => digit.repeat(40);
/** W1: an agent saved its work in the middle, its delivery was accepted, and the pull request is open. */
export const sampleChange = (other: Partial<Known> = {}): Known => ({
  versions: [{ number: 1, tip: commitOf("3"), promotedAt: "2026-12-26T10:30:00.000Z" }],
  publishedVersion: 1,
  pullRequest: { number: 7, url: "https://github.com/acme/shop/pull/7" },
  points: [commitOf("2"), commitOf("3")],
  episodes: [],
  losses: [],
  effects: [],
  readAt: "2026-12-26T10:35:00.000Z",
  ...other,
});

/** Of a unit whose agent did nothing yet. */
const nothing: Known = {
  versions: [],
  publishedVersion: null,
  pullRequest: null,
  points: [],
  episodes: [],
  losses: [],
  effects: [],
  readAt: null,
};

/** Two units are registered. In the first act of the agent of `unit`, it gets a sandbox. */
export type ChangeSituationSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<ChangeSituation>;
  unit: string;
  /** No agent ever works for it. */
  other: string;
  damage: (unit: string) => Promise<void>;
  /** The agent asks to save a commit. Answers it. */
  save: () => Promise<string>;
  /** The delivery of the agent, with one more commit, is accepted. Answers its commit. */
  accept: () => Promise<string>;
  /** The version is on GitHub, with its pull request, which was read there again. Answers it, and when it was read. */
  publish: () => Promise<{
    readonly number: number;
    readonly url: string;
    readonly readAt: string;
  }>;
  /** Somebody merged the pull request, and nobody knows where yet. Answers when it was seen, and when the Factory reads it again. */
  merge: () => Promise<{ readonly since: string; readonly nextAt: string }>;
  /** GitHub no longer takes what the Factory writes in the pull request. Answers when it refused it. */
  refuse: () => Promise<string>;
  /** The agent stopped with a commit, a stash and a Git repository inside the code, and nothing could be saved. */
  fail: () => Promise<{ readonly episode: string; readonly commit: Commit }>;
  /** Somebody tries again, later, and it fails again. */
  failAgain: () => Promise<void>;
  /** Now what can be saved is. Answers the commit. */
  saveAll: () => Promise<string>;
  /** The sandbox ended. */
  cease: () => Promise<void>;
  /** The team gives up what is at risk. */
  discard: (episode: string) => Promise<void>;
};

/** The same before and after a restart. */
async function known({ open }: ChangeSituationSetup, unit: string) {
  const answer = await (await open()).read({ unit });
  assert(answer.kind === "known", answer.kind);
  assert.deepEqual(await (await open()).read({ unit }), answer);
  return answer;
}

export const changeSituationContractTests = contractTests<ChangeSituation, ChangeSituationSetup>(
  "change-situation",
  "provided",
  {
    read: {
      known: {
        "nobody worked yet": async (setup) => {
          const answer = await known(setup, setup.unit);
          assert.deepEqual(answer, { kind: "known", ...nothing });
          return answer;
        },
        "what the agent did is kept, and then it is a version": async (setup) => {
          const { unit } = setup;
          const saved = await setup.save();
          const before = await known(setup, unit);
          assert.deepEqual(before, { kind: "known", ...nothing, points: [saved] });
          const tip = await setup.accept();
          const answer = await known(setup, unit);
          const { versions, points, ...others } = answer;
          const promotedAt = versions[0]?.promotedAt;
          assert.isString(promotedAt);
          assert.deepEqual(versions, [{ number: 1, tip, promotedAt: promotedAt! }]);
          assert.deepEqual(points, [saved, tip]);
          assert.deepInclude({ ...nothing, kind: "known" }, others);
          return answer;
        },
        "the version is on GitHub, and its pull request is open": async (setup) => {
          const { unit } = setup;
          const saved = await setup.save();
          const tip = await setup.accept();
          const { versions } = await known(setup, unit);
          const { readAt, ...pullRequest } = await setup.publish();
          const answer = await known(setup, unit);
          const { promotedAt } = versions[0]!;
          const published = sampleChange({
            versions: [{ number: 1, tip, promotedAt }],
            points: [saved, tip],
            pullRequest,
            readAt,
          });
          assert.deepEqual(answer, { kind: "known", ...published });
          return answer;
        },
        "somebody merged it, and where is still to be known": async (setup) => {
          await setup.accept();
          await setup.publish();
          const { since, nextAt } = await setup.merge();
          const answer = await known(setup, setup.unit);
          const [{ effect, ...pending }, ...others] = answer.effects as [
            (typeof answer.effects)[0],
          ];
          assert.isNotEmpty(effect);
          assert.deepEqual(pending, { type: "integration", since, nextAt, lastCheckedAt: since });
          assert.isEmpty(others);
          return answer;
        },
        "GitHub refuses the comment of the pull request: nobody tries again": async (setup) => {
          await setup.accept();
          await setup.publish();
          const since = await setup.refuse();
          const answer = await known(setup, setup.unit);
          const [{ effect, ...pending }, ...others] = answer.effects as [
            (typeof answer.effects)[0],
          ];
          assert.isNotEmpty(effect);
          assert.deepEqual(pending, { type: "comment", since, nextAt: null, lastCheckedAt: since });
          assert.isEmpty(others);
          return answer;
        },
        "what could not be saved is at risk, until it is": async (setup) => {
          const { unit } = setup;
          const { episode } = await setup.fail();
          const first = await known(setup, unit);
          assert.isEmpty(first.points);
          assert.lengthOf(first.episodes, 1);
          const { cause, openedAt, lastTriedAt } = first.episodes[0]!;
          assert.isNotEmpty(cause.text);
          assert.equal(lastTriedAt, openedAt);
          await setup.failAgain();
          const { episodes } = await known(setup, unit);
          const next = episodes[0]?.lastTriedAt;
          assert(next !== undefined && next > openedAt);
          assert.deepEqual(episodes, [{ episode, cause, openedAt, lastTriedAt: next }]);
          const saved = await setup.saveAll();
          const answer = await known(setup, unit);
          assert.isEmpty(answer.episodes);
          assert.isEmpty(answer.losses);
          assert.deepEqual(answer.points, [saved]);
          return answer;
        },
        "the sandbox ended: what went with it, one for each cause": async (setup) => {
          const { commit } = await setup.fail();
          await setup.cease();
          return await lost(setup, "sandbox-vanished", commit);
        },
        "the team gave up what was at risk": async (setup) => {
          const { episode, commit } = await setup.fail();
          await setup.discard(episode);
          return await lost(setup, "discarded", commit);
        },
      },
      "unknown-unit": {
        "nobody registered it": async ({ open }) =>
          await (await open()).read({ unit: "0c1d2e3f-0000-4000-8000-000000000000" }),
      },
      unreadable: {
        "its record is damaged, and the other one answers as before": async (setup) => {
          const { unit, other } = setup;
          const before = await known(setup, other);
          await setup.damage(unit);
          assert.deepEqual(await known(setup, other), before);
          return await (await setup.open()).read({ unit });
        },
      },
    },
  },
);

/** Nothing is at risk any more, and nothing that was lost is among what is kept. */
async function lost(setup: ChangeSituationSetup, code: string, commit: Commit) {
  const answer = await known(setup, setup.unit);
  const { losses } = answer;
  const at = losses[0]?.at;
  assert.isString(at);
  const line = { at: at!, lost: [], dataMissing: false };
  const causes = losses.map(({ cause }) => cause);
  assert(causes.every(({ text }) => text !== ""));
  assert.deepEqual(
    losses.map((loss) => ({ ...loss, cause: loss.cause.code })),
    [
      { ...line, cause: code, lost: [commit] },
      { ...line, cause: "stash-lost" },
      { ...line, cause: "nested-repository" },
    ],
  );
  assert.isEmpty(answer.episodes);
  assert.isEmpty(answer.points);
  return answer;
}

/** `kept`: what each unit answers from now on, as `sampleChange`. */
export function changeSituationStandIn(): ChangeSituation & {
  readonly kept: Map<string, Known | "unreadable">;
} {
  const kept = new Map<string, Known | "unreadable">();
  return {
    kept,
    async read({ unit }) {
      const found = kept.get(unit);
      if (!found) return { kind: "unknown-unit" };
      return found === "unreadable" ? { kind: found } : { kind: "known", ...found };
    },
  };
}
