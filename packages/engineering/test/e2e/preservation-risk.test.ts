import { assert } from "vitest";
import {
  preservationRiskContractTests,
  preservationRiskStandIn,
  sampleRisk,
} from "../../api-test/preservation-risk.ts";
import { w1 } from "./engineering.ts";
import { working } from "./working.ts";

preservationRiskContractTests("stand-in", async () => {
  const standIn = preservationRiskStandIn();
  const { episodes, discards } = standIn;
  let safePoint: string | null = null;
  let last = 0;
  const fail = (other: Parameters<typeof sampleRisk>[0], episode = `e${(last += 1)}`) => {
    const risk = sampleRisk({ safePoint, ...other });
    episodes.set(episode, { unit: "u1", isOpen: true, risk });
    return { episode, commits: risk.atRisk };
  };
  return {
    open: async () => standIn,
    unit: "u1",
    save: async () => (safePoint = "c1"),
    fail: async () => fail({}),
    failInSilence: async () => fail({ atRisk: [], dataMissing: true }).episode,
    failWhileActive: async () => fail({ discardable: false }).episode,
    failAgain: async () => void fail({}, "e1"),
    saveAll: async () => void (episodes.get("e1")!.isOpen = false),
    losses: async () =>
      [...discards.keys()].map((id) => {
        const { atRisk: lost, dataMissing } = episodes.get(id)!.risk;
        return { lost, dataMissing };
      }),
  };
});

preservationRiskContractTests("real", async (t) => {
  const place = await working(t);
  const { commit, preserve, sandboxOperation, requestPreservation, changeOf } = place;
  const take = sandboxOperation.takeFile.bind(sandboxOperation);
  let cessation = 0;
  const failed = async (final: boolean) => {
    const answer = await preserve((cessation += 1), { final });
    assert(answer.kind === "not-preserved" && answer.risk.episode !== null, answer.kind);
    return answer.risk.episode;
  };
  return {
    async open() {
      (await place.restart()).start();
      place.logged.length = 0;
      return place.module().preservationRisk;
    },
    unit: w1,
    async save() {
      const saved = await commit("c1");
      assert.equal((await requestPreservation("1")).kind, "answered");
      return saved;
    },
    async fail() {
      const commits = [];
      for (const subject of ["c2", "c3"]) commits.push({ commit: await commit(subject), subject });
      sandboxOperation.takeFile = async () => ({ kind: "missing" });
      return { episode: await failed(false), commits };
    },
    async failInSilence() {
      await commit("c2");
      sandboxOperation.disconnect("S1");
      return await failed(true);
    },
    async failWhileActive() {
      sandboxOperation.disconnect("S1");
      const asked = requestPreservation("1");
      assert.equal((await place.answered(asked)).kind, "tool-error");
      return changeOf().episodes[0]!.id;
    },
    failAgain: async () => {
      await failed(false);
    },
    async saveAll() {
      sandboxOperation.takeFile = take;
      assert.equal((await preserve((cessation += 1), { final: false })).kind, "preserved");
    },
    losses: async () =>
      changeOf().occurrences.flatMap(({ losses }) =>
        losses.map(({ commits: lost, isDataMissing: dataMissing }) => ({ lost, dataMissing })),
      ),
  };
});
