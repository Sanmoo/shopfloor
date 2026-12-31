import { expect, test } from "vitest";
import type { Point } from "../../src/domain/change.ts";
import { w1 } from "./installation.ts";
import {
  begin,
  commits,
  dirty,
  files,
  type Place,
  point,
  type Request,
  threeTimes,
} from "./working.ts";

const none = files();
const loss = (other: object) => ({
  sandbox: "S1",
  at: expect.any(String) as string,
  commits: [],
  isDataMissing: false,
  hasStash: false,
  nested: none,
  isDiscarded: false,
  ...other,
});
const vanished = loss({ isDataMissing: true });

type Row = {
  readonly when: string;
  readonly mayModify?: boolean;
  readonly asked?: Partial<Request>;
  readonly begin: (place: Place) => void | Promise<void>;
  readonly expected: string;
  readonly points?: readonly Point[];
  readonly loose?: readonly string[];
  readonly losses?: readonly object[];
};
const accepted = async ({ leave, inspect }: Place) => {
  leave("c1");
  await inspect();
};

test.for<Row>([
  {
    when: "there are commits, and the folder is clean",
    begin: ({ leave }) => leave("c2"),
    expected: "preserved",
    points: [point("c2")],
  },
  {
    when: "there is also something in no commit",
    begin({ leave, s1 }) {
      leave("c1", dirty);
      s1.rest = "e1";
    },
    expected: "preserved",
    points: [point("e1", { isEmergency: true })],
  },
  {
    when: "there is only a new file",
    begin({ leave, s1 }) {
      leave("c1", { untracked: files("new.ts") });
      s1.rest = "e1";
    },
    expected: "preserved",
    points: [point("e1", { isEmergency: true })],
  },
  {
    when: "what is in no commit is only in the index",
    begin({ leave, s1 }) {
      leave("c1", dirty);
      s1.rest = "c1";
    },
    expected: "preserved",
    points: [point("c1")],
  },
  {
    when: "the sandbox goes on, and has something in no commit",
    asked: { final: false },
    begin: ({ leave }) => leave("c1", { ...dirty, hasStash: true }),
    expected: "preserved",
    points: [point("c1")],
  },
  {
    when: "the sandbox goes on, and there is no commit",
    asked: { final: false },
    begin: ({ leave }) => leave("a1", dirty),
    expected: "nothing-to-preserve",
  },
  {
    when: "HEAD and the branch are not at a commit, and the sandbox goes on",
    asked: { final: false },
    begin: ({ leave }) => leave("a1", { head: null, branch: null, ...dirty }),
    expected: "nothing-to-preserve",
  },
  {
    when: "HEAD is not at a commit: the files are over the branch",
    begin({ leave, s1 }) {
      leave("a1", { head: null, branch: "c1", ...dirty });
      s1.rest = "e1";
    },
    expected: "preserved",
    points: [point("e1", { isEmergency: true })],
  },
  {
    when: "there is no commit at all: the files are over what the agent got",
    begin({ leave, s1 }) {
      leave("a1", { head: null, branch: null, ...dirty });
      s1.rest = "d1";
    },
    expected: "preserved",
    points: [point("d1")],
  },
  {
    when: "nothing changed",
    begin: () => {},
    expected: "nothing-to-preserve",
  },
  {
    when: "a stash and a repository are gone with it, and the commits are not",
    begin: ({ leave }) => leave("c1", { hasStash: true, nested: files("web/") }),
    expected: "preserved",
    points: [point("c1")],
    losses: [loss({ hasStash: true, nested: files("web/") })],
  },
  {
    when: "there was only a stash",
    begin: ({ leave }) => leave("a1", { hasStash: true }),
    expected: "loss-recorded",
    losses: [loss({ hasStash: true })],
  },
  {
    when: "HEAD and the branch went each one its way",
    begin: ({ leave }) => leave("d1", { branch: "c2" }),
    expected: "preserved",
    points: [point("c2")],
    loose: ["d1"],
  },
  {
    when: "HEAD is of another start",
    begin: ({ leave }) => leave("x1", { branch: "c1" }),
    expected: "preserved",
    points: [point("x1", { refusal: "unrelated-history" }), point("c1")],
  },
  {
    when: "the branch is of another start",
    begin: ({ leave }) => leave("c1", { branch: "x1" }),
    expected: "preserved",
    points: [point("x1", { refusal: "unrelated-history" })],
    loose: ["c1"],
  },
  {
    when: "it could only read, and HEAD has a commit",
    mayModify: false,
    begin: ({ leave }) => leave("c1", { branch: "a1" }),
    expected: "preserved",
    points: [point("c1", { refusal: "content-changed" })],
  },
  {
    when: "it could only read, and the branch has a commit",
    mayModify: false,
    begin: ({ leave }) => leave("a1", { branch: "c1" }),
    expected: "preserved",
    points: [point("c1", { refusal: "content-changed" })],
  },
  {
    when: "it could only read, and left something in no commit",
    mayModify: false,
    begin({ leave, s1 }) {
      leave("a1", dirty);
      s1.rest = "d1";
    },
    expected: "preserved",
    points: [point("d1", { refusal: "content-changed", isEmergency: true })],
  },
  {
    when: "it could only read, and did",
    mayModify: false,
    begin: () => {},
    expected: "nothing-to-preserve",
  },
  {
    when: "nobody worked there since the accepted delivery, and something went on",
    asked: { nothingRan: true },
    async begin(place) {
      await accepted(place);
      place.leave("c2", dirty);
      place.s1.rest = "e3";
    },
    expected: "preserved",
    points: [point("c1")],
    loose: ["e3"],
  },
  {
    when: "the same, with a history of another start",
    asked: { nothingRan: true },
    async begin(place) {
      await accepted(place);
      place.leave("x1");
    },
    expected: "preserved",
    points: [point("c1"), point("x1", { refusal: "unrelated-history" })],
  },
  {
    when: "the same, with a commit in HEAD and another in the branch",
    asked: { nothingRan: true },
    async begin(place) {
      await accepted(place);
      place.leave("d1", { branch: "c2" });
    },
    expected: "preserved",
    points: [point("c1")],
    loose: ["c2", "d1"],
  },
  {
    when: "nobody worked there since the accepted delivery, and nothing changed",
    asked: { nothingRan: true },
    begin: accepted,
    expected: "preserved",
    points: [point("c1")],
  },
  {
    when: "the agent worked after the accepted delivery",
    async begin(place) {
      await accepted(place);
      place.leave("c2");
    },
    expected: "preserved",
    points: [point("c1"), point("c2")],
  },
  {
    when: "the occurrence is over: another one began",
    async begin(place) {
      place.leave("c1");
      const [occurrence] = place.changeOf().occurrences;
      place.change({ occurrences: [{ ...occurrence!, isOpen: false }] });
    },
    expected: "preserved",
    loose: ["c1"],
  },
  {
    when: "the sandbox ended, and an agent worked there",
    begin({ leave, cease }) {
      leave("c1");
      cease();
    },
    expected: "loss-recorded",
    losses: [vanished],
  },
  {
    when: "the sandbox ended, and nobody worked there since the accepted delivery",
    asked: { nothingRan: true },
    async begin(place) {
      await accepted(place);
      place.cease();
    },
    expected: "preserved",
    points: [point("c1")],
  },
  {
    when: "the sandbox ended, and nobody ever worked there",
    asked: { nothingRan: true },
    begin: ({ cease }) => cease(),
    expected: "nothing-to-preserve",
  },
  {
    when: "it ends while its commits come: the ones that were seen are known",
    begin({ leave, local, sandboxSituation }) {
      leave("c1");
      local.receiving = "damaged";
      sandboxSituation.verify = async () => ({ kind: "ceased" });
    },
    expected: "loss-recorded",
    losses: [loss({ commits: commits("c1") })],
  },
  {
    when: "nobody worked there since the accepted delivery, and it ends with what went on",
    asked: { nothingRan: true },
    async begin(place) {
      await accepted(place);
      place.leave("c1", dirty);
      place.sandboxSituation.verify = async () => ({ kind: "ceased" });
    },
    expected: "loss-recorded",
    points: [point("c1")],
    losses: [vanished],
  },
  {
    when: "it does not answer, and nobody worked there since the accepted delivery",
    asked: { nothingRan: true },
    async begin(place) {
      await accepted(place);
      place.s1.troubles.push(...threeTimes("silent" as const));
    },
    expected: "preserved",
    points: [point("c1")],
  },
  {
    when: "it does not answer, and then it ended",
    begin({ s1, sandboxSituation }) {
      s1.troubles.push(...threeTimes("silent" as const));
      sandboxSituation.verify = async () => ({ kind: "ceased" });
    },
    expected: "loss-recorded",
    losses: [vanished],
  },
  {
    when: "it goes on and does not answer, and nobody worked there since the accepted delivery",
    asked: { final: false, nothingRan: true },
    async begin(place) {
      await accepted(place);
      place.s1.isBroken = true;
    },
    expected: "preserved",
    points: [point("c1")],
  },
  {
    when: "nobody asked for the code there",
    asked: { sandbox: "S9", nothingRan: true },
    begin: () => {},
    expected: "nothing-to-preserve",
  },
])(
  "saved: $when",
  async ({
    mayModify,
    asked = {},
    begin: happen,
    expected,
    points = [],
    loose = [],
    losses = [],
  }) => {
    const place = await begin(mayModify);
    await happen(place);
    const { preserve, changeOf, refs, preservation, s1 } = place;
    expect(await preserve(asked)).toEqual({ kind: expected });

    const change = changeOf();
    const [occurrence] = change.occurrences;
    expect(occurrence).toMatchObject({ points, losses });
    expect(change.loose).toEqual(loose);
    // Nothing in the record can be lost with the sandbox.
    const kept = [...loose, ...points.map(({ commit }) => commit)];
    expect(refs()).toEqual(expect.arrayContaining(kept.map((each) => `refs/units/${w1}/${each}`)));
    const { sandbox = "S1", final = true } = asked;
    expect(preservation.told).toEqual(final ? [`release ${sandbox}`] : []);
    expect(change.left).toEqual(final ? [{ sandbox, outcome: expected, isFinal: true }] : []);

    // The same question, and it does not look at the sandbox again.
    s1.isBroken = true;
    expect(await preserve(asked)).toEqual({ kind: expected });
    expect(changeOf()).toBe(change);
  },
);

/** What the team reads, by the code. */
const causes = {
  "sandbox-silent": "o ambiente não responde",
  "installation-full": "a Instalação está sem espaço",
  "delivery-too-large": "o trabalho do Builder passa de 1 GB",
  "delivery-damaged": "os commits chegaram do ambiente com defeito",
  "emergency-commit-failed": "não foi possível criar o commit de segurança",
  "version-damaged": "a versão guardada não está íntegra",
};
type AtRisk = Omit<Row, "expected" | "losses"> & {
  readonly cause: keyof typeof causes;
  /** The end of its text. */
  readonly because?: string;
  /** What the Factory saw there, and did not save. */
  readonly atRisk?: readonly string[];
  readonly dataMissing: boolean;
  readonly safePoint?: string;
};

test.for<AtRisk>([
  {
    when: "the sandbox does not answer",
    begin: ({ s1 }) => void s1.troubles.push(...threeTimes("silent" as const)),
    cause: "sandbox-silent",
    dataMissing: true,
  },
  {
    when: "the sandbox refuses",
    begin: ({ s1 }) => void s1.troubles.push(...threeTimes("refused" as const)),
    cause: "sandbox-silent",
    dataMissing: true,
  },
  {
    when: "the sandbox that goes on does not answer, and there is a good point",
    asked: { final: false, cessation: 2 },
    async begin({ s1, leave, preserve }) {
      leave("c1");
      await preserve({ final: false });
      s1.troubles.push(...threeTimes("silent" as const));
    },
    cause: "sandbox-silent",
    dataMissing: true,
    points: [point("c1")],
    safePoint: "c1",
  },
  {
    when: "the commit of what is in none cannot be made: the ones of the agent are saved all the same",
    begin: ({ leave }) => leave("c1", dirty),
    cause: "emergency-commit-failed",
    dataMissing: true,
    points: [point("c1")],
    safePoint: "c1",
  },
  {
    when: "it cannot be made because of some files, and the team reads which ones",
    begin({ leave, s1 }) {
      leave("c1", dirty);
      s1.names = ["a", "b`\n", "c", "d", "e", "f"];
    },
    cause: "emergency-commit-failed",
    because: ", por causa de `a`, `b `, `c`, `d`, `e` e outros",
    dataMissing: true,
    points: [point("c1")],
    safePoint: "c1",
  },
  {
    when: "the sandbox stops answering before that commit",
    begin({ leave, s1 }) {
      leave("c1", dirty);
      s1.onRead = () => void s1.troubles.push(...threeTimes("silent" as const));
    },
    cause: "sandbox-silent",
    atRisk: ["c1"],
    dataMissing: true,
  },
  {
    when: "that commit does not come: the ones of the agent are saved all the same",
    begin({ leave, s1 }) {
      leave("c1", dirty);
      s1.rest = "e1";
      s1.largeCommit = "e1";
    },
    cause: "delivery-too-large",
    dataMissing: true,
    points: [point("c1")],
    safePoint: "c1",
  },
  {
    when: "only one of the two tips can come: it is saved",
    begin({ leave, s1 }) {
      leave("d1", { branch: "c2" });
      s1.largeCommit = "d1";
    },
    cause: "delivery-too-large",
    atRisk: ["d1"],
    dataMissing: false,
    points: [point("c2")],
    safePoint: "c2",
  },
  {
    when: "the commits do not come, and the folder is clean: that is all there is",
    begin({ leave, local }) {
      leave("c2");
      local.receiving = "damaged";
    },
    cause: "delivery-damaged",
    atRisk: ["c2", "c1"],
    dataMissing: false,
  },
  {
    when: "the commits do not come, and there are more than the ones that were told",
    begin({ leave, local }) {
      leave("c2", { onlyThere: { commits: commits("c2"), isCut: true } });
      local.receiving = "damaged";
    },
    cause: "delivery-damaged",
    atRisk: ["c2"],
    dataMissing: true,
  },
  {
    when: "the commits do not come, and there is a stash",
    begin({ leave, local }) {
      leave("c1", { hasStash: true });
      local.receiving = "damaged";
    },
    cause: "delivery-damaged",
    atRisk: ["c1"],
    dataMissing: true,
  },
  {
    when: "the commits do not come, and there is a repository inside the code",
    begin({ leave, local }) {
      leave("c1", { nested: files("web/") });
      local.receiving = "damaged";
    },
    cause: "delivery-damaged",
    atRisk: ["c1"],
    dataMissing: true,
  },
  {
    when: "the commits do not come, although nobody worked there: something is there",
    asked: { nothingRan: true },
    begin({ leave, local }) {
      leave("c1");
      local.receiving = "damaged";
    },
    cause: "delivery-damaged",
    atRisk: ["c1"],
    dataMissing: false,
  },
  {
    when: "this machine has no room for them",
    begin({ leave, local }) {
      leave("c1");
      local.receiving = "full";
    },
    cause: "installation-full",
    atRisk: ["c1"],
    dataMissing: false,
  },
  {
    when: "they are over the limit",
    begin({ leave, s1 }) {
      leave("c1");
      s1.isTooLarge = true;
    },
    cause: "delivery-too-large",
    atRisk: ["c1"],
    dataMissing: false,
  },
  {
    when: "what the unit kept is gone, with the repository",
    async begin({ leave, local, preserve }) {
      leave("c1");
      await preserve({ final: false });
      leave("c2");
      local.repositories.clear();
    },
    asked: { cessation: 2 },
    cause: "version-damaged",
    atRisk: ["c2"],
    dataMissing: true,
    points: [point("c1")],
    safePoint: "c1",
  },
  {
    when: "the same, and the sandbox has the only copy of what the unit kept",
    async begin({ leave, local, preserve }) {
      leave("c1");
      await preserve({ final: false });
      local.repositories.clear();
    },
    asked: { cessation: 2 },
    cause: "version-damaged",
    dataMissing: true,
    points: [point("c1")],
    safePoint: "c1",
  },
])(
  "at risk: $when",
  async ({
    asked,
    begin: happen,
    cause,
    because = "",
    atRisk = [],
    dataMissing,
    points = [],
    safePoint = "a1",
  }) => {
    const place = await begin();
    await happen(place);
    const { preserve, changeOf, answers, preservation, clock } = place;
    const { size } = answers.preserved;
    const risk = {
      episode: "e1",
      cause: { code: cause, text: `${causes[cause]}${because}` },
      safePoint,
      atRisk: atRisk.map((each) => ({ code: "commit", text: `\`${each}\` \`make ${each}\`` })),
      dataMissing,
    };
    expect(await preserve(asked)).toEqual({ kind: "not-preserved", risk });
    expect(changeOf()).toMatchObject({
      occurrences: [{ points, losses: [] }],
      left: [],
      episodes: [{ id: "e1", isOpen: true, atRisk: commits(...atRisk) }],
    });
    expect(answers.preserved.size).toBe(size);
    expect(preservation.told).toEqual(["openEpisode S1 e1"]);
    // It counts from when the three steps ended.
    const at = Temporal.Instant.from(changeOf().episodes[0]!.lastTriedAt);
    expect(at.until(clock.now()).total("minutes")).toBeLessThanOrEqual(8);
  },
);

test.for<Omit<Row, "expected"> & { readonly expected: string }>([
  {
    when: "its repository did not come from GitHub",
    begin({ leave, local, github }) {
      leave("c1");
      local.repositories.clear();
      github.isDown = true;
    },
    expected: "its repository did not come from GitHub yet",
  },
  {
    when: "`git` does not read them",
    begin({ leave, local }) {
      leave("c1");
      local.studying = "commits";
    },
    expected: "the commits of c1 cannot be read",
  },
  {
    when: "it is gone, and nobody knows whether they came before",
    async begin({ leave, local, preserve, cease }) {
      leave("c1");
      local.receiving = "damaged";
      await preserve();
      cease();
      local.keeping = "failed";
    },
    expected: "nobody knows whether the commit c1 is here",
  },
  {
    when: "an agent worked where nobody put the code",
    asked: { sandbox: "S9" },
    begin: () => {},
    expected: "S9 has no code",
  },
  {
    when: "nobody knows the unit",
    asked: { unit: "nobody" },
    begin: () => {},
    expected: "the unit nobody does not exist",
  },
])("nobody knows, and it is said: $when", async ({ asked, begin: happen, expected }) => {
  const place = await begin();
  await happen(place);
  const { preserve, changeOf, answers, preservation } = place;
  await expect(preserve(asked)).rejects.toThrow(expected);
  expect(answers.preserved.size).toBe(0);
  expect(changeOf()).toMatchObject({ occurrences: [{ points: [], losses: [] }], left: [] });
  expect(preservation.told).not.toContain("release S1");
});

test("what was not saved is saved when it is asked again, with the same number", async () => {
  const { leave, preserve, local, changeOf, preservation } = await begin();
  leave("c1");
  local.receiving = "damaged";
  expect(await preserve()).toMatchObject({ kind: "not-preserved" });
  local.receiving = null;
  expect(await preserve()).toEqual({ kind: "preserved" });
  expect(changeOf()).toMatchObject({
    occurrences: [{ points: [{ commit: "c1" }] }],
    episodes: [{ isOpen: false }],
    looks: [],
    debts: [],
  });
  expect(preservation.told).toEqual(["openEpisode S1 e1", "closeEpisode S1 e1", "release S1"]);
});

test("the next number asks about what is there by then, until the final one", async () => {
  const { s1, leave, preserve, changeOf, preservation } = await begin();
  leave("c1");
  await preserve({ final: false });
  expect(changeOf().looks).toEqual([]);
  leave("c1", dirty);
  s1.rest = "e1";
  expect(await preserve({ cessation: 2 })).toEqual({ kind: "preserved" });
  leave("c2");
  // As when it was saved, and the answer came too late, many times.
  expect(await preserve({ cessation: 3 })).toEqual({ kind: "preserved" });
  expect(changeOf().occurrences[0]!.points.map(({ commit }) => commit)).toEqual(["c1", "e1"]);
  expect(preservation.told).toEqual(["release S1"]);
});

test("a final question never has the answer of one that did not look at the files", async () => {
  const { leave, preserve } = await begin();
  leave("a1", dirty);
  expect(await preserve({ final: false })).toEqual({ kind: "nothing-to-preserve" });
  expect(await preserve()).toMatchObject({ kind: "not-preserved" });
});

test("a sandbox that ended is one loss, although two ask, and the next agent knows it", async () => {
  const { cease, preserve, changeOf, prepare } = await begin();
  cease();
  expect(await preserve({ final: false })).toEqual({ kind: "loss-recorded" });
  expect(await preserve({ cessation: 2 })).toEqual({ kind: "loss-recorded" });
  expect(changeOf().occurrences[0]!.losses).toHaveLength(1);
  const ready = await prepare({ attempt: 2 });
  expect(ready).toMatchObject({ recovery: [{ code: "data-missing" }] });
});

test("after the final one, a delivery that nobody judged is not judged", async () => {
  const { leave, preserve, inspect, answers } = await begin();
  leave("c1");
  await preserve();
  expect(await inspect()).toEqual({ kind: "not-inspectable" });
  expect(answers.inspected.size).toBe(0);
});

test("when the module stops, nothing is recorded, although nobody worked there", async () => {
  const { preserve, create, answers, preservation } = await begin();
  const created = create();
  created.stop();
  await expect(preserve({ nothingRan: true }, created)).rejects.toThrow("the module stopped");
  expect(answers.preserved.size).toBe(0);
  expect(preservation.told).toEqual([]);
});

/** What was seen, the commits, the record with the answer, the release, and the record of it. */
const writesOfAll = 5;
test("the final one has as many writes as the falls below", async () => {
  const { writes, leave, preserve } = await begin();
  leave("c1");
  const { done } = writes;
  await preserve();
  expect(writes.done - done).toBe(writesOfAll);
});

test.each(Array.from({ length: writesOfAll + 1 }, (_, last) => last))(
  "a fall after %i writes of the final one: it is released only after the record, and saved once",
  async (last) => {
    const { writes, leave, preserve, changeOf, preservation, refs } = await begin();
    leave("c1");
    writes.last = writes.done + last;
    const before = await preserve().catch(() => null);
    expect(before).toEqual(last < writesOfAll ? null : { kind: "preserved" });
    expect(changeOf().debts.length > 0).toBe(last === 3 || last === 4);
    expect(preservation.told).toEqual(last > 3 ? ["release S1"] : []);
    expect(refs().includes(`refs/units/${w1}/c1`)).toBe(last > 1);

    writes.last = Number.POSITIVE_INFINITY;
    expect(await preserve()).toEqual({ kind: "preserved" });
    expect(changeOf()).toMatchObject({
      occurrences: [{ points: [{ commit: "c1" }] }],
      left: [{ sandbox: "S1", outcome: "preserved" }],
      debts: [],
    });
    expect(new Set(preservation.told)).toEqual(new Set(["release S1"]));
  },
);
