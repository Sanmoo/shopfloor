import { assert, vi } from "vitest";
import {
  changeSituationContractTests,
  changeSituationStandIn,
  sampleChange,
} from "../../api-test/change-situation.ts";
import { nestedLost, stashLost } from "../../src/domain/fact.ts";
import { engineeringFor, w1, w2 } from "./engineering.ts";
import { type Working, workingIn } from "./working.ts";

changeSituationContractTests("stand-in", async () => {
  const standIn = changeSituationStandIn();
  const { kept } = standIn;
  const none = { publishedVersion: null, pullRequest: null, readAt: null };
  let u1 = sampleChange({ ...none, versions: [], points: [] });
  kept.set("u1", u1).set("u2", u1);
  const change = (next: Partial<typeof u1>) => void kept.set("u1", (u1 = { ...u1, ...next }));
  const [at, later] = ["2026-12-26T10:00:00.000Z", "2026-12-26T10:10:00.000Z"];
  const cause = { code: "sandbox-silent", text: "o ambiente não responde" };
  const [episode, commit] = ["e1", { commit: "c1", subject: "c1" }];
  const failed = (lastTriedAt: string) =>
    change({ episodes: [{ episode, openedAt: at, cause, lastTriedAt }] });
  const lose = (code: string, text: string) => {
    const line = { at, lost: [], dataMissing: false };
    const causes = [stashLost, nestedLost({ total: 1, names: ["web/"] })];
    const losses = causes.map((each) => ({ ...line, cause: each }));
    change({
      episodes: [],
      losses: [{ ...line, cause: { code, text }, lost: [commit] }, ...losses],
    });
  };
  return {
    open: async () => standIn,
    unit: "u1",
    other: "u2",
    damage: async (unit) => void kept.set(unit, "unreadable"),
    async save() {
      change({ points: ["c1"] });
      return "c1";
    },
    async accept() {
      change({ versions: [{ number: 1, tip: "c2", promotedAt: at }], points: ["c1", "c2"] });
      return "c2";
    },
    async publish() {
      const pullRequest = { number: 7, url: "https://github.com/acme/shop/pull/7" };
      change({ publishedVersion: 1, pullRequest, readAt: later });
      return { ...pullRequest, readAt: later };
    },
    async merge() {
      const [since, nextAt] = ["2026-12-26T10:11:00.000Z", "2026-12-26T10:12:00.000Z"];
      const effect = { effect: "u1/integration", type: "integration", since, nextAt } as const;
      change({ readAt: since, effects: [{ ...effect, lastCheckedAt: since }] });
      return { since, nextAt };
    },
    async refuse() {
      const effect = { effect: "u1/comment", type: "comment", since: later, nextAt: null } as const;
      change({ effects: [{ ...effect, lastCheckedAt: later }] });
      return later;
    },
    async fail() {
      failed(at);
      return { episode, commit };
    },
    failAgain: async () => failed(later),
    async saveAll() {
      change({ episodes: [], points: ["c1"] });
      return "c1";
    },
    cease: async () => lose("sandbox-vanished", "o ambiente sumiu"),
    discard: async () => lose("discarded", "o time aceitou a perda"),
  };
});

changeSituationContractTests("real", async (t) => {
  const place = await engineeringFor(t);
  await place.register(w1);
  await place.register(w2, "43");
  const { database, sandboxOperation } = place;
  const take = sandboxOperation.takeFile.bind(sandboxOperation);
  let agent: Working | undefined;
  const working = async () => (agent ??= await workingIn(place));
  let cessation = 0;
  async function preserve() {
    const answer = await (await working()).preserve((cessation += 1), { final: true });
    return answer.kind === "not-preserved" ? answer.risk.episode : null;
  }
  const rows = () => database.read.all("SELECT * FROM changes");
  return {
    async open() {
      const module = await place.restart();
      module.start();
      return {
        async read(request) {
          const before = rows();
          const answer = await module.changeSituation.read(request);
          assert.deepEqual(rows(), before);
          return answer;
        },
      };
    },
    unit: w1,
    other: w2,
    damage: async (unit) => void place.damageChange(unit),
    async save() {
      const { commit, requestPreservation } = await working();
      const saved = await commit("c1");
      assert.equal((await requestPreservation("1")).kind, "answered");
      return saved;
    },
    async accept() {
      const { commit, inspect } = await working();
      const tip = await commit("c2");
      assert.equal((await inspect(1)).kind, "acceptable");
      return tip;
    },
    async publish() {
      const pullRequest = await (await working()).publish();
      // Until the next cycle.
      await place.clock.advance(60_000);
      return await vi.waitFor(
        async () => {
          const answer = await place.module().changeSituation.read({ unit: w1 });
          assert(answer.kind === "known" && answer.readAt !== null);
          return { ...pullRequest, readAt: answer.readAt };
        },
        { timeout: 9_000, interval: 5 },
      );
    },
    async merge() {
      // GitHub does not say which commit it is.
      place.state.repositories[0]!.pullRequests[0]!.state = "merged";
      await place.clock.advance(60_000);
      return await vi.waitFor(
        async () => {
          const { readinessSituation, changeSituation } = place.module();
          const readiness = await readinessSituation.read({ unit: w1 });
          assert(readiness.kind === "known" && readiness.state === "integrated");
          const change = await changeSituation.read({ unit: w1 });
          const since = change.kind === "known" && change.readAt;
          assert(since);
          const [cycle] = database.read.all("SELECT started_at FROM cycle");
          const next = Temporal.Instant.from(String(cycle!["started_at"])).add({ minutes: 1 });
          return { since, nextAt: next.toString({ fractionalSecondDigits: 3 }) };
        },
        { timeout: 9_000, interval: 5 },
      );
    },
    async refuse() {
      place.state.repositories[0]!.pullRequests[0]!.isLocked = true;
      const { pullRequestActs, readinessSituation } = place.module();
      await pullRequestActs.informWorkBlock({ unit: w1, version: 1, text: "x" });
      await vi.waitFor(
        async () => {
          const readiness = await readinessSituation.read({ unit: w1 });
          const isBlocked = readiness.kind === "known" && readiness.comment.state === "blocked";
          if (!isBlocked) await place.clock.advance(10_000);
          assert(isBlocked);
        },
        { timeout: 9_000, interval: 5 },
      );
      const [row] = database.read.all("SELECT document ->> '$.blocked.at' AS at FROM comments");
      return String(row!["at"]);
    },
    async fail() {
      const { commit, inside } = await working();
      const made = await commit("c1");
      await inside("echo later > code.txt; git stash --quiet; git init --quiet web");
      sandboxOperation.takeFile = async () => ({ kind: "missing" });
      const episode = await preserve();
      assert(episode !== null);
      return { episode, commit: { commit: made, subject: "c1" } };
    },
    async failAgain() {
      assert(await preserve());
    },
    async saveAll() {
      const { inside } = await working();
      await inside("git stash drop --quiet; rm -r web");
      sandboxOperation.takeFile = take;
      assert.isNull(await preserve());
      return await inside("git rev-parse HEAD");
    },
    async cease() {
      (await working()).vanish("S1");
      await place.module().resourceChanges.changed({ owner: { type: "work", unit: w1 } });
    },
    async discard(episode) {
      const act = { unit: w1, episode, act: "act-1" };
      assert.equal((await place.module().preservationRisk.discarded(act)).kind, "recorded");
    },
  };
});
