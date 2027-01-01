import type { Around } from "@factory/execution/api/change-around-activity";
import { expect, test } from "vitest";
import type { Change } from "../../src/domain/change.ts";
import type { CheckoutState } from "../../src/domain/inspection.ts";
import { emptySandbox } from "../doubles/workspace.ts";
import { installation, minute, w1 } from "./installation.ts";

const activity = { unit: w1, run: "r1", position: "0", attempt: 1 };
const request: Around = { ...activity, sandbox: "S1", mayModify: true };

/** The agent works in S1, from `a1`. */
async function begin(mayModify = true, place = installation()) {
  const s1 = emptySandbox();
  place.sandboxes.set("S1", s1);
  place.sandboxes.set("S2", emptySandbox());
  for (const sandbox of ["S1", "S2"])
    place.sandboxSituation.situations.set(sandbox, { kind: "alive" });
  await place.create().declare({ ...activity, request: 1 });
  await place.create().prepare({ ...request, mayModify });
  return {
    ...place,
    s1,
    changeOf: () => place.changes.get(w1)!,
    refs: () => [...place.local.repositories.get(777)!.refs.keys()],
    /** The unit has earlier work outside its branch: the last commit, and the ones before it. */
    giveLoose: (...commits: readonly string[]) => {
      const { objects, refs } = place.local.repositories.get(777)!;
      for (const commit of commits) objects.add(commit);
      const last = commits.at(-1)!;
      refs.set(`refs/units/${w1}/${last}`, last);
      place.changes.set(w1, { ...place.changes.get(w1)!, loose: [last] });
    },
    /** What the agent leaves in S1. */
    leave: (commit: string, left: Partial<CheckoutState> = {}) => {
      s1.checkout!.commit = commit;
      s1.checkout!.left = left;
    },
    /** With the clock at the end of the three steps. */
    inspect: async (delivery = 1, created = place.create(), other: Partial<Around> = {}) => {
      const asked = created.inspect({ ...request, mayModify, ...other, delivery });
      asked.catch(() => undefined);
      for (const _ of [1, 2]) await place.clock.advance(2 * minute);
      return await asked;
    },
  };
}
type Place = Awaited<ReturnType<typeof begin>>;

const acceptable = (version: string | null) => ({
  kind: "acceptable",
  version,
  change: { produced: version !== null, exists: version !== null, hasPullRequest: false },
});
const correctable = (...codes: readonly string[]) => ({
  kind: "correctable",
  reasons: codes.map((code) => expect.objectContaining({ code })),
});
const contentChanged = {
  kind: "integrity-lost",
  fact: { code: "content-changed", text: "o código mudou numa atividade que só podia ler" },
};
const unrelated = {
  kind: "integrity-lost",
  fact: { code: "unrelated-history", text: "o histórico não corresponde ao que foi entregue" },
};
const files = (...names: readonly string[]) => ({ total: names.length, names });
const dirty = { uncommitted: files("pay.ts") };
const threeTimes = <T>(value: T) => [value, value, value];

type Row = { when: string; begin: (place: Place) => void };
test.for<
  Row & {
    mayModify?: boolean;
    expected: object;
    points?: readonly string[];
    loose?: readonly string[];
  }
>([
  {
    when: "the sandbox answers in the third step",
    begin({ s1, leave }) {
      leave("c1");
      s1.troubles.push("silent", "refused");
    },
    expected: acceptable("c1"),
    points: ["c1"],
  },
  {
    when: "it may only read, and HEAD moved, although the rest is wrong too",
    mayModify: false,
    begin: ({ leave }) => leave("x1", dirty),
    expected: contentChanged,
    points: ["x1"],
  },
  {
    when: "it may only read, and a file changed",
    mayModify: false,
    begin: ({ leave }) => leave("a1", dirty),
    expected: contentChanged,
  },
  {
    when: "it may only read, and there is a new file, or a repository",
    mayModify: false,
    begin: ({ leave }) => leave("a1", { untracked: files("new.ts"), nested: files("web/") }),
    expected: correctable("untracked-files", "untracked-files"),
  },
  {
    when: "it may only read, and looks at another commit that it got",
    mayModify: false,
    begin({ leave, giveLoose }) {
      giveLoose("c1", "c2");
      leave("c1", { branch: "a1", isOnBranch: false });
    },
    expected: correctable("not-on-branch"),
    loose: ["c2"],
  },
  {
    when: "it may only read, and changed a file at another commit that it got",
    mayModify: false,
    begin({ leave, giveLoose }) {
      giveLoose("c1", "c2");
      leave("c1", { ...dirty, branch: "a1", isOnBranch: false });
    },
    expected: contentChanged,
    loose: ["c2"],
  },
  {
    when: "it may only read, and the branch moved",
    mayModify: false,
    begin: ({ leave }) => leave("a1", { branch: "c1", isOnBranch: false }),
    expected: contentChanged,
    points: ["c1"],
  },
  {
    when: "it may only read, HEAD moved, and its commits do not come",
    mayModify: false,
    begin({ leave, local }) {
      leave("c1");
      local.receiving = "damaged";
    },
    expected: contentChanged,
  },
  {
    when: "it may only read, and nothing changed",
    mayModify: false,
    begin: () => {},
    expected: acceptable(null),
  },
  {
    when: "it may only read, and the branch is gone",
    mayModify: false,
    begin: ({ leave }) => leave("a1", { branch: null, isOnBranch: false }),
    expected: correctable("not-on-branch"),
  },
  {
    when: "the commits come, and all is right",
    begin: ({ leave }) => leave("c2"),
    expected: acceptable("c2"),
    points: ["c2"],
  },
  {
    when: "there is no commit",
    begin: () => {},
    expected: acceptable(null),
  },
  {
    when: "the history is of another start, although the rest is wrong too",
    begin: ({ leave }) => leave("x1", dirty),
    expected: unrelated,
    points: ["x1"],
  },
  {
    when: "only HEAD is of another start",
    begin: ({ leave }) => leave("x1", { branch: "c1", isOnBranch: false }),
    expected: unrelated,
    points: ["x1", "c1"],
  },
  {
    when: "something is wrong in the folder and in the commits",
    begin: ({ leave }) => leave("e2", { ...dirty, hasStash: true }),
    expected: correctable(
      "uncommitted-changes",
      "stash-pending",
      "emergency-commit",
      "file-too-large",
    ),
    points: ["e2"],
  },
  {
    when: "a message closes an issue, and something is wrong in the folder",
    begin: ({ leave }) => leave("f1", { hasStash: true }),
    expected: correctable("stash-pending", "closes-issue"),
    points: ["f1"],
  },
  {
    when: "it may only read what another one left, whose message closes an issue",
    mayModify: false,
    begin({ leave, changes, changeOf }) {
      leave("f1");
      const [sandbox] = changeOf().sandboxes;
      changes.set(w1, { ...changeOf(), sandboxes: [{ ...sandbox!, commit: "f1" } as never] });
    },
    expected: acceptable("f1"),
    points: ["f1"],
  },
  {
    when: "a commit that is already here cannot be kept, and something is wrong in the folder",
    begin({ leave, local }) {
      leave("a1", dirty);
      local.keeping = "failed";
    },
    expected: correctable("uncommitted-changes"),
  },
  {
    when: "the commits do not come, and something is wrong in the folder",
    begin({ leave, local }) {
      leave("e2", dirty);
      local.receiving = "damaged";
    },
    expected: correctable("uncommitted-changes"),
  },
  {
    when: "HEAD went on from the branch",
    begin: ({ leave }) => leave("c2", { branch: "c1", isOnBranch: false }),
    expected: correctable("not-on-branch"),
    points: ["c2"],
  },
  {
    when: "the branch went on from HEAD",
    begin: ({ leave }) => leave("c1", { branch: "c2", isOnBranch: false }),
    expected: correctable("not-on-branch"),
    points: ["c2"],
  },
  {
    when: "HEAD is where the unit started, and the branch went on",
    begin: ({ leave }) => leave("a1", { branch: "c2", isOnBranch: false }),
    expected: correctable("not-on-branch"),
    points: ["c2"],
  },
  {
    when: "HEAD is in work that the unit already had, and the branch went on",
    begin({ leave, giveLoose }) {
      giveLoose("d1");
      leave("d1", { branch: "c2", isOnBranch: false });
    },
    expected: correctable("not-on-branch"),
    points: ["c2"],
    loose: ["d1"],
  },
  {
    when: "HEAD and the branch went each one its way",
    begin: ({ leave }) => leave("d1", { branch: "c2", isOnBranch: false }),
    expected: correctable("not-on-branch"),
    points: ["c2"],
    loose: ["d1"],
  },
])(
  "judged: $when",
  async ({ mayModify = true, begin: happen, expected, points = [], loose = [] }) => {
    const place = await begin(mayModify);
    happen(place);
    const { inspect, answers, changeOf, refs } = place;
    expect(await inspect()).toEqual(expected);
    expect(answers.inspected.size).toBe(1);

    const { versions, occurrences, ...change } = changeOf();
    const left = occurrences.flatMap((each) => each.points.map(({ commit }) => commit));
    expect(left).toEqual(points);
    expect(change.loose).toEqual(loose);
    // Nothing in the record can be lost with the sandbox.
    const kept = [...versions.map(({ tip }) => tip), ...loose, ...points];
    expect(refs()).toEqual(expect.arrayContaining(kept.map((each) => `refs/units/${w1}/${each}`)));
  },
);

const silent = { code: "sandbox-silent", text: "o ambiente não responde" };
const damaged = {
  code: "delivery-damaged",
  text: "os commits chegaram do ambiente com defeito",
};
const commit = (name: string) => ({ code: "commit", text: `\`${name}\` \`make ${name}\`` });
test.for<
  Row & { mayModify?: boolean; cause: object; atRisk?: readonly object[]; dataMissing?: boolean }
>([
  {
    when: "the sandbox does not answer",
    begin: ({ s1 }) => void s1.troubles.push(...threeTimes("silent" as const)),
    cause: silent,
    dataMissing: true,
  },
  {
    when: "the sandbox refuses",
    begin: ({ s1 }) => void s1.troubles.push(...threeTimes("refused" as const)),
    cause: silent,
    dataMissing: true,
  },
  {
    when: "the commits do not come, and nothing is wrong in the folder",
    begin({ leave, local }) {
      leave("c2");
      local.receiving = "damaged";
    },
    cause: damaged,
    atRisk: [commit("c2"), commit("c1")],
  },
  {
    when: "`git` does not say why they do not come",
    begin({ leave, local }) {
      leave("c1");
      local.receiving = "failed";
    },
    cause: damaged,
    atRisk: [commit("c1")],
  },
  {
    when: "this machine has no room for them",
    begin({ leave, local }) {
      leave("c1");
      local.receiving = "full";
    },
    cause: { code: "installation-full", text: "a Instalação está sem espaço" },
    atRisk: [commit("c1")],
  },
  {
    when: "they are over the limit",
    begin({ leave, s1 }) {
      leave("c1");
      s1.isTooLarge = true;
    },
    cause: { code: "delivery-too-large", text: "o trabalho do Builder passa de 1 GB" },
    atRisk: [commit("c1")],
  },
  {
    when: "it may only read, only HEAD moved, and nothing says whose commit it is",
    mayModify: false,
    begin({ leave, local }) {
      leave("c1", { branch: "a1", isOnBranch: false });
      local.receiving = "failed";
    },
    cause: damaged,
    atRisk: [commit("c1")],
  },
])(
  "at risk: $when",
  async ({ begin: happen, mayModify, cause, atRisk = [], dataMissing = false }) => {
    const place = await begin(mayModify);
    happen(place);
    const { inspect, answers, changeOf, preservation } = place;
    const risk = { episode: "e1", cause, safePoint: "a1", atRisk, dataMissing };
    expect(await inspect()).toEqual({ kind: "not-preserved", risk });
    expect(changeOf()).toMatchObject({ versions: [], episodes: [{ id: "e1", isOpen: true }] });
    expect(answers.inspected.size).toBe(0);
    expect(preservation.told).toEqual(["openEpisode S1 e1"]);
  },
);

test.each([
  ["commits", "the commits of c1 cannot be read"],
  ["files", "the files of c1 cannot be read"],
  ["messages", "the messages of c1 cannot be read"],
] as const)("nobody knows, and it is said: `git` does not read the %s", async (what, expected) => {
  const { leave, local, inspect, answers, changeOf } = await begin();
  leave("c1");
  local.studying = what;
  await expect(inspect()).rejects.toThrow(expected);
  expect(changeOf()).toMatchObject({ versions: [], episodes: [] });
  expect(answers.inspected.size).toBe(0);
});

test("a delivery that has to be corrected opens no episode, and an open one says how the last try ended", async () => {
  const { leave, inspect, local, s1, changeOf, preservation } = await begin();
  leave("c1", dirty);
  local.receiving = "damaged";
  expect(await inspect(1)).toEqual(correctable("uncommitted-changes"));
  expect(changeOf().episodes).toEqual([]);

  s1.troubles.push(...threeTimes("silent" as const));
  // What was seen before is what is known.
  expect(await inspect(2)).toMatchObject({ risk: { cause: silent, atRisk: [commit("c1")] } });
  const { openedAt } = changeOf().episodes[0]!;
  expect(await inspect(2)).toEqual(correctable("uncommitted-changes"));
  expect(changeOf().episodes).toMatchObject([
    { openedAt, isOpen: true, cause: damaged, isActive: true },
  ]);
  expect(changeOf().episodes[0]!.lastTriedAt > openedAt).toBe(true);

  local.receiving = null;
  expect(await inspect(3)).toEqual(correctable("uncommitted-changes"));
  expect(changeOf().episodes).toMatchObject([{ isOpen: false }]);
  expect(preservation.told).toEqual(["openEpisode S1 e1", "closeEpisode S1 e1"]);
});

test("a delivery that has to be corrected does not wait for the repository, and the episode stays as it was", async () => {
  const { leave, inspect, local, github, s1, changeOf } = await begin();
  leave("c1", dirty);
  s1.troubles.push(...threeTimes("silent" as const));
  await inspect(1);
  const { episodes } = changeOf();
  local.repositories.clear();
  github.isDown = true;
  expect(await inspect(1)).toEqual(correctable("uncommitted-changes"));
  // The agent has work to do there again.
  expect(changeOf().episodes).toEqual([{ ...episodes[0], isActive: true }]);
});

test("a sandbox that ended before anyone looked is not judged, and that is not kept", async () => {
  const { leave, inspect, sandboxSituation, answers } = await begin();
  leave("c1", dirty);
  sandboxSituation.situations.set("S1", { kind: "ceased" });
  expect(await inspect()).toEqual({ kind: "not-inspectable" });
  expect(answers.inspected.size).toBe(0);
});

test("the sandbox that ends while the delivery is judged is not judged", async () => {
  const { s1, leave, inspect, sandboxSituation, local } = await begin();
  leave("c1");
  s1.troubles.push(...threeTimes("silent" as const));
  sandboxSituation.verify = async () => ({ kind: "ceased" });
  expect(await inspect()).toEqual({ kind: "not-inspectable" });
  local.receiving = "damaged";
  expect(await inspect()).toEqual({ kind: "not-inspectable" });
});

test("a delivery that is over the limit is not asked for again", async () => {
  const { s1, leave, create, clock } = await begin();
  leave("c1");
  s1.isTooLarge = true;
  const asked = create().inspect({ ...request, delivery: 1 });
  asked.catch(() => undefined);
  await clock.advance(0);
  expect(await asked).toMatchObject({ risk: { cause: { code: "delivery-too-large" } } });
});

test("what was not judged is judged when it is asked again, and without the sandbox if it was", async () => {
  const { s1, leave, inspect, local } = await begin();
  leave("c1");
  local.receiving = "damaged";
  expect(await inspect()).toMatchObject({ kind: "not-preserved" });
  local.receiving = null;
  expect(await inspect()).toEqual(acceptable("c1"));
  s1.checkout = null;
  expect(await inspect()).toEqual(acceptable("c1"));
});

test("two that ask about the same delivery at once have one answer", async () => {
  const { leave, create, changeOf } = await begin();
  leave("c1");
  const { inspect } = create();
  const ask = () => inspect({ ...request, delivery: 1 });
  expect(await Promise.all([ask(), ask()])).toEqual([acceptable("c1"), acceptable("c1")]);
  expect(changeOf().versions).toHaveLength(1);
});

test("commits that already came do not come again", async () => {
  const { s1, leave, inspect } = await begin();
  leave("c1");
  await inspect(1);
  s1.isTooLarge = true;
  expect(await inspect(2)).toEqual(acceptable("c1"));
});

test("a version counts also after the end of the unit", async () => {
  const { changes, changeOf, leave, inspect } = await begin();
  changes.set(w1, { ...changeOf(), endedAt: "2026-12-26T11:00:00.000Z" });
  leave("c1");
  expect(await inspect()).toEqual(acceptable("c1"));
  expect(changeOf()).toMatchObject({ versions: [{ tip: "c1" }] });
});

test("only the occurrence that has its code in the sandbox can deliver there", async () => {
  const { inspect, create, changes, changeOf } = await begin();
  await expect(inspect(1, create(), { position: "1" })).rejects.toThrow("no code for the position");
  await expect(inspect(1, create(), { unit: "nobody" })).rejects.toThrow("nobody has no code");
  changes.set(w1, { ...changeOf(), startCommit: null } as Change);
  await expect(inspect()).rejects.toThrow("has no code");
});

test("a repository whose folder is gone comes again, unless there is work that was only there", async () => {
  const { leave, inspect, local, github, create, clock, s1 } = await begin();
  leave("c1");
  local.repositories.clear();
  github.isDown = true;
  await expect(inspect()).rejects.toThrow("did not come from GitHub yet");
  github.isDown = false;

  const again = create();
  const asked = again.inspect({ ...request, delivery: 1 });
  await clock.advance(0);
  await again.work();
  expect(await asked).toEqual(acceptable("c1"));

  local.repositories.clear();
  s1.checkout!.commit = "c2";
  const cause = { code: "version-damaged", text: "a versão guardada não está íntegra" };
  expect(await inspect(2)).toMatchObject({ kind: "not-preserved", risk: { cause } });
  expect(local.repositories.size).toBe(0);
});

test("when the module stops, nothing is recorded", async () => {
  const { leave, inspect, create, answers, s1 } = await begin();
  leave("c1", dirty);
  const created = create();
  s1.onTake = created.stop;
  s1.isTooLarge = true;
  await expect(inspect(1, created)).rejects.toThrow("the module stopped");
  expect(answers.inspected.size).toBe(0);
});

/** What a delivery leaves, and how many writes its judgement has. */
const judgements = [
  { what: "a new commit", left: {}, writesOfAll: 3, expected: acceptable("c1") },
  {
    what: "a new commit in the branch, and HEAD in one that is already here",
    left: { head: "a1", isOnBranch: false },
    writesOfAll: 4,
    expected: correctable("not-on-branch"),
  },
];
test.each(judgements)(
  "the judgement of $what has as many writes as the falls below",
  async ({ left, writesOfAll }) => {
    const { writes, leave, inspect } = await begin();
    leave("c1", left);
    const { done } = writes;
    await inspect();
    expect(writes.done - done).toBe(writesOfAll);
  },
);

test.each(
  judgements.flatMap((each) =>
    Array.from({ length: each.writesOfAll + 1 }, (_, last) => ({ ...each, last })),
  ),
)(
  "a fall after $last writes of the judgement of $what: it is kept once",
  async ({ left, writesOfAll, expected, last }) => {
    const { writes, leave, inspect, changeOf } = await begin();
    leave("c1", left);
    // After the last one, only what the answer reads is left.
    if (last < writesOfAll) writes.last = writes.done + last;
    const before = await inspect().catch(() => null);
    expect(before).toEqual(last < writesOfAll ? null : expected);

    writes.last = Number.POSITIVE_INFINITY;
    expect(await inspect()).toEqual(expected);
    const isAccepted = expected.kind === "acceptable";
    expect(changeOf().versions.map(({ tip }) => tip)).toEqual(isAccepted ? ["c1"] : []);
    expect(changeOf().occurrences).toMatchObject([{ points: [{ commit: "c1" }] }]);
  },
);
