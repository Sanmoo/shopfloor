import {
  readinessSituationContractTests,
  readinessSituationStandIn,
  sampleReadiness,
} from "../../api-test/readiness-situation.ts";
import { commentsIn, pullRequestsIn } from "../../src/adapters/records.ts";
import { bodyFor, noComment } from "../../src/domain/comment.ts";
import { newMerge } from "../../src/domain/merge.ts";
import { engineeringFor, w1, w2 } from "./engineering.ts";

readinessSituationContractTests("stand-in", async () => {
  const standIn = readinessSituationStandIn();
  const none = sampleReadiness({
    state: "none",
    integration: { kind: "no-pull-request" },
    comment: { state: "none", cause: null },
  });
  const waiting = { state: "waiting", cause: null } as const;
  standIn.kept.set("u1", none).set("u2", none);
  return {
    open: async () => standIn,
    unit: "u1",
    other: "u2",
    damage: async (unit) => void standIn.kept.set(unit, "unreadable"),
    publish: async () => void standIn.kept.set("u1", sampleReadiness({ comment: waiting })),
    merge: async (integration) =>
      void standIn.kept.set("u1", { state: "integrated", integration, comment: waiting }),
    async comment(state) {
      const cause = { code: "comment-removed", text: "o comentário foi apagado" };
      const comment = { state, cause: state === "blocked" ? cause : null };
      standIn.kept.set("u1", sampleReadiness({ comment }));
    },
  };
});

readinessSituationContractTests("real", async (t) => {
  const { register, restart, damageChange, database, clock } = await engineeringFor(t);
  await register(w1);
  await register(w2, "43");
  const pullRequests = pullRequestsIn(database, clock);
  const url = "https://github.com/acme/shop/pull/7";
  const at = "2026-12-26T10:00:00.000Z";
  const linked = {
    number: 7,
    node: "PR_7",
    url,
    state: "open",
    readAt: null,
    merge: null,
  } as const;
  return {
    open: async () => (await restart()).readinessSituation,
    unit: w1,
    other: w2,
    damage: async (unit) => void damageChange(unit),
    // From the records. `life.feature` and the tests of each contract prove how they come to be so.
    publish: async () => pullRequests.save(w1, { tip: "c1", linked }),
    async comment(state) {
      const comments = commentsIn(database, clock);
      const id = "k3v9x2m7q1ab";
      const around = {
        change: { base: "main", endedAt: null },
        own: { tip: "c1", linked },
        publications: [],
      };
      const sent = bodyFor(w1, id, noComment, around, at)!;
      const blocked = state === "blocked" ? { at, code: "comment-removed" as const } : null;
      const confirmed = { at, sent, body: sent };
      comments.save(w1, { ...noComment, id, confirmed: blocked ? null : confirmed, blocked });
    },
    async merge({ kind }) {
      const landing = { commit: "m1", branch: "release/2.x", repository: "acme/shop" };
      const outcome = kind === "undetermined" ? null : kind;
      const merge = { ...newMerge(at), landing, outcome };
      pullRequests.save(w1, { tip: "c1", linked: { ...linked, state: "merged", merge } });
    },
  };
});
