import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { PreservationRisk } from "../src/api/preservation-risk.ts";
import type { Commit, Fact } from "../src/api/types.ts";

type Risk = Omit<Extract<Awaited<ReturnType<PreservationRisk["read"]>>, { kind: "open" }>, "kind">;
type Known = { readonly unit: string; readonly episode: string };

/** An agent of `unit` works in a sandbox, and nothing is saved yet. Each function that fails to save the work answers the episode. */
export type PreservationRiskSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<PreservationRisk>;
  unit: string;
  /** Saves something. Answers its commit. */
  save: () => Promise<string>;
  /** The agent stopped, with two more commits, and none could be saved. */
  fail: () => Promise<{ readonly episode: string; readonly commits: readonly Commit[] }>;
  /** The same, and the sandbox did not even say what it has. */
  failInSilence: () => Promise<string>;
  /** The agent itself asked to save its work, and it goes on. */
  failWhileActive: () => Promise<string>;
  /** Execution asks again, now with the agent stopped, and it still fails. */
  failAgain: () => Promise<void>;
  /** Now all of it could be saved. */
  saveAll: () => Promise<void>;
  /** What the unit recorded as lost, one for each loss, from the oldest. */
  losses: () => Promise<
    readonly { readonly lost: readonly Commit[]; readonly dataMissing: boolean }[]
  >;
};

async function readOpen(risk: PreservationRisk, known: Known) {
  const answer = await risk.read(known);
  assert(answer.kind === "open", answer.kind);
  assert.isNotEmpty(answer.cause.text);
  return answer;
}

export const preservationRiskContractTests = contractTests<PreservationRisk, PreservationRiskSetup>(
  "preservation-risk",
  "provided",
  {
    read: {
      open: {
        "the commits that would be lost, and where the work goes on from, also after a restart":
          async (setup) => {
            const { unit } = setup;
            const saved = await setup.save();
            const { episode, commits } = await setup.fail();
            const first = await readOpen(await setup.open(), { unit, episode });
            const answer = await readOpen(await setup.open(), { unit, episode });
            assert.deepEqual(answer, first);
            const { safePoint, atRisk, dataMissing, discardable } = answer;
            assert.equal(safePoint, saved);
            assert.sameDeepMembers([...atRisk], [...commits]);
            assert.isFalse(dataMissing);
            assert.isTrue(discardable);
            return answer;
          },
        "nobody knows what there is, and nothing was saved": async (setup) => {
          const { unit } = setup;
          const episode = await setup.failInSilence();
          const answer = await readOpen(await setup.open(), { unit, episode });
          assert.isNull(answer.safePoint);
          assert.isEmpty(answer.atRisk);
          assert.isTrue(answer.dataMissing);
          return answer;
        },
        "nobody gives up what the agent is still doing, until it stops": async (setup) => {
          const { unit } = setup;
          const known = { unit, episode: await setup.failWhileActive() };
          assert.isFalse((await readOpen(await setup.open(), known)).discardable);
          await setup.failAgain();
          const answer = await readOpen(await setup.open(), known);
          assert.isTrue(answer.discardable);
          return answer;
        },
      },
      closed: {
        "the work was saved": async (setup) => {
          const { unit } = setup;
          const { episode } = await setup.fail();
          await setup.saveAll();
          return await (await setup.open()).read({ unit, episode });
        },
      },
      "unknown-episode": {
        "nobody ever opened it, or it is of another unit": async (setup) => {
          const { unit } = setup;
          const { episode } = await setup.fail();
          const risk = await setup.open();
          assert.equal((await risk.read({ unit, episode: "none" })).kind, "unknown-episode");
          return await risk.read({ unit: "another-unit", episode });
        },
      },
    },
    discarded: {
      recorded: {
        "what is lost is what was shown, and it is in the records": async (setup) => {
          const { unit } = setup;
          const { episode } = await setup.fail();
          const risk = await setup.open();
          const { atRisk: lost, dataMissing } = await readOpen(risk, { unit, episode });
          assert.isEmpty(await setup.losses());
          const answer = await risk.discarded({ unit, episode, act: "act-1" });
          await setup.open();
          assert.deepEqual(await setup.losses(), [{ lost, dataMissing }]);
          return answer;
        },
        "not while the agent still works there, and the same act once it stops": async (setup) => {
          const { unit } = setup;
          const act = { unit, episode: await setup.failWhileActive(), act: "act-1" };
          const risk = await setup.open();
          const refused = await risk.discarded(act).catch(() => "refused");
          assert.equal(refused, "refused");
          assert.isEmpty(await setup.losses());
          await setup.failAgain();
          return await (await setup.open()).discarded(act);
        },
        "the same act again, also after a restart, loses nothing more": async (setup) => {
          const { unit } = setup;
          const episode = await setup.failInSilence();
          const act = { unit, episode, act: "act-1" };
          const risk = await setup.open();
          await risk.discarded(act);
          const losses = await setup.losses();
          await risk.discarded(act);
          const again = await setup.open();
          const answer = await again.discarded(act);
          assert.equal((await again.read({ unit, episode })).kind, "closed");
          assert.lengthOf(losses, 1);
          assert.deepEqual(await setup.losses(), losses);
          return answer;
        },
      },
      "already-closed": {
        "the work was saved, and it is not lost; the same act again says the same, and what failed after it stays open":
          async (setup) => {
            const { unit } = setup;
            const { episode } = await setup.fail();
            await setup.saveAll();
            const { episode: next } = await setup.fail();
            assert.notEqual(next, episode);
            const act = { unit, episode, act: "act-1" };
            const answer = await (await setup.open()).discarded(act);
            const risk = await setup.open();
            assert.deepEqual(await risk.discarded(act), answer);
            await readOpen(risk, { unit, episode: next });
            assert.isEmpty(await setup.losses());
            return answer;
          },
        "another act gave it up": async (setup) => {
          const { unit } = setup;
          const { episode } = await setup.fail();
          await (await setup.open()).discarded({ unit, episode, act: "act-1" });
          const answer = await (await setup.open()).discarded({ unit, episode, act: "act-2" });
          assert.lengthOf(await setup.losses(), 1);
          return answer;
        },
      },
      "unknown-episode": {
        "nobody ever opened it, or it is of another unit": async (setup) => {
          const { unit } = setup;
          const { episode } = await setup.fail();
          const risk = await setup.open();
          const other = await risk.discarded({ unit: "another-unit", episode, act: "act-1" });
          assert.equal(other.kind, "unknown-episode");
          const answer = await risk.discarded({ unit, episode: "none", act: "act-1" });
          assert.isEmpty(await setup.losses());
          assert.equal((await risk.read({ unit, episode })).kind, "open");
          return answer;
        },
      },
    },
  },
);

export type PreservationRiskControls = {
  /** The episodes of each unit, by the identity. The test writes the ones that it needs. */
  readonly episodes: Map<string, { readonly unit: string; readonly risk: Risk; isOpen: boolean }>;
  /** The act that gave up each episode. */
  readonly discards: Map<string, string>;
};

export const sampleRisk = (other: Partial<Risk> = {}): Risk => ({
  safePoint: null,
  atRisk: [{ commit: "c3d4e5f".padEnd(40, "0"), subject: "ajusta o parser" }],
  dataMissing: false,
  cause: { code: "sandbox-silent", text: "o ambiente não responde" } satisfies Fact,
  discardable: true,
  ...other,
});

export function preservationRiskStandIn(): PreservationRisk & PreservationRiskControls {
  const episodes: PreservationRiskControls["episodes"] = new Map();
  const discards = new Map<string, string>();
  function find({ unit, episode }: Known) {
    const known = episodes.get(episode);
    return known?.unit === unit ? known : undefined;
  }
  return {
    episodes,
    discards,
    async read(request) {
      const known = find(request);
      if (known === undefined) return { kind: "unknown-episode" };
      return known.isOpen ? { kind: "open", ...known.risk } : { kind: "closed" };
    },
    async discarded({ act, ...request }) {
      const known = find(request);
      if (known === undefined) return { kind: "unknown-episode" };
      if (known.isOpen && !known.risk.discardable)
        throw new Error(`the agent still works on what ${request.episode} has`);
      if (known.isOpen) discards.set(request.episode, act);
      known.isOpen = false;
      return { kind: discards.get(request.episode) === act ? "recorded" : "already-closed" };
    },
  };
}
