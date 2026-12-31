import type { ChangeAroundActivity } from "@factory/execution/api/change-around-activity";
import { expect, test } from "vitest";
import type { Change, Point } from "../../src/domain/change.ts";
import type { CheckoutState } from "../../src/domain/inspection.ts";
import { emptySandbox } from "../doubles/workspace.ts";
import { installation, minute, w1 } from "./installation.ts";

type Request = Parameters<ChangeAroundActivity["preserve"]>[0];
const activity = { unit: w1, run: "r1", position: "0", attempt: 1 };
const request: Request = {
  ...activity,
  sandbox: "S1",
  mayModify: true,
  cessation: 1,
  final: true,
  nothingRan: false,
};

/** An agent works in S1, from `a1`. */
async function begin(mayModify = true) {
  const place = installation();
  const s1 = emptySandbox();
  for (const [sandbox, state] of [
    ["S1", s1],
    ["S2", emptySandbox()],
    ["S9", emptySandbox()],
  ] as const) {
    place.sandboxes.set(sandbox, state);
    place.sandboxSituation.situations.set(sandbox, { kind: "alive" });
  }
  const changeOf = () => place.changes.get(w1)!;
  const change = (other: Partial<Change>) => place.changes.set(w1, { ...changeOf(), ...other });
  /** With the clock at the end of the three steps. */
  async function answered<Answer>(asked: Promise<Answer>): Promise<Answer> {
    asked.catch(() => undefined);
    for (const _ of [1, 2, 3, 4]) await place.clock.advance(2 * minute);
    return await asked;
  }
  await place.create().declare({ ...activity, request: 1 });
  await place.create().prepare({ ...activity, sandbox: "S1", mayModify });
  return {
    ...place,
    s1,
    changeOf,
    change,
    refs: () => [...place.local.repositories.get(777)!.refs.keys()],
    leave: (commit: string, left: Partial<CheckoutState> = {}) => {
      s1.checkout!.commit = commit;
      s1.checkout!.left = left;
    },
    cease: () => void place.sandboxSituation.situations.set("S1", { kind: "ceased" }),
    prepare: (other: object) =>
      place.create().prepare({ ...activity, sandbox: "S2", mayModify, ...other }),
    inspect: () =>
      answered(place.create().inspect({ ...activity, sandbox: "S1", mayModify, delivery: 1 })),
    preserve: (other: Partial<Request> = {}, created = place.create()) =>
      answered(created.preserve({ ...request, mayModify, ...other })),
  };
}
type Place = Awaited<ReturnType<typeof begin>>;

const files = (...names: readonly string[]) => ({ total: names.length, names });
const none = files();
const dirty = { uncommitted: files("pay.ts") };
const point = (commit: string, other: Partial<Point> = {}): Point => ({
  commit,
  isEmergency: false,
  refusal: null,
  ...other,
});
const loss = (other: object) => ({
  sandbox: "S1",
  at: expect.any(String) as string,
  commits: [],
  isDataMissing: false,
  hasStash: false,
  nested: none,
  ...other,
});
const vanished = loss({ isDataMissing: true });
const threeTimes = <T>(value: T) => [value, value, value];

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
    losses: [loss({ isDataMissing: true, commits: ["c1"] })],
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
    const { preserve, changeOf, refs, released, s1 } = place;
    expect(await preserve(asked)).toEqual({ kind: expected });

    const change = changeOf();
    const [occurrence] = change.occurrences;
    expect(occurrence).toMatchObject({ points, losses });
    expect(change.loose).toEqual(loose);
    // Nothing in the record can be lost with the sandbox.
    const kept = [...loose, ...points.map(({ commit }) => commit)];
    expect(refs()).toEqual(expect.arrayContaining(kept.map((each) => `refs/units/${w1}/${each}`)));
    const { sandbox = "S1", final = true } = asked;
    expect(released).toEqual(final ? [sandbox] : []);
    expect(change.left).toEqual(final ? [{ sandbox, outcome: expected, isReleased: true }] : []);

    // The same question, and it does not look at the sandbox again.
    s1.isBroken = true;
    expect(await preserve(asked)).toEqual({ kind: expected });
    expect(changeOf()).toBe(change);
  },
);

test.for<Omit<Row, "expected"> & { readonly expected: string }>([
  {
    when: "the sandbox does not answer",
    begin: ({ s1 }) => void s1.troubles.push(...threeTimes("silent" as const)),
    expected: "o ambiente não responde",
  },
  {
    when: "the sandbox refuses",
    begin: ({ s1 }) => void s1.troubles.push(...threeTimes("refused" as const)),
    expected: "o ambiente não responde",
  },
  {
    when: "the commit of what is in none cannot be made",
    begin: ({ leave }) => leave("c1", dirty),
    expected: "não foi possível criar o commit de segurança",
  },
  {
    when: "the sandbox stops answering before that commit",
    begin({ leave, s1 }) {
      leave("c1", dirty);
      s1.onRead = () => void s1.troubles.push(...threeTimes("silent" as const));
    },
    expected: "o ambiente não responde",
  },
  {
    when: "the commits do not come",
    begin({ leave, local }) {
      leave("c1");
      local.receiving = "damaged";
    },
    expected: "os commits chegaram do ambiente com defeito",
  },
  {
    when: "the commits do not come, although nobody worked there: something is there",
    asked: { nothingRan: true },
    begin({ leave, local }) {
      leave("c1");
      local.receiving = "damaged";
    },
    expected: "os commits chegaram do ambiente com defeito",
  },
  {
    when: "this machine has no room for them",
    begin({ leave, local }) {
      leave("c1");
      local.receiving = "full";
    },
    expected: "a Instalação está sem espaço",
  },
  {
    when: "they are over the limit",
    begin({ leave, s1 }) {
      leave("c1");
      s1.isTooLarge = true;
    },
    expected: "o trabalho do Builder passa de 1 GB",
  },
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
])("not saved, and it is said: $when", async ({ asked, begin: happen, expected }) => {
  const place = await begin();
  await happen(place);
  const { preserve, changeOf, answers, released } = place;
  const before = changeOf();
  await expect(preserve(asked)).rejects.toThrow(expected);
  expect(changeOf()).toBe(before);
  expect(answers.preserved.size).toBe(0);
  expect(released).toEqual([]);
});

test("what was not saved is saved when it is asked again, with the same number", async () => {
  const { leave, preserve, local, changeOf } = await begin();
  leave("c1");
  local.receiving = "damaged";
  await expect(preserve()).rejects.toThrow("was not saved");
  local.receiving = null;
  expect(await preserve()).toEqual({ kind: "preserved" });
  expect(changeOf().occurrences).toMatchObject([{ points: [{ commit: "c1" }] }]);
});

test("the next number asks about what is there by then, until the final one", async () => {
  const { s1, leave, preserve, changeOf, released } = await begin();
  leave("c1");
  await preserve({ final: false });
  leave("c1", dirty);
  s1.rest = "e1";
  expect(await preserve({ cessation: 2 })).toEqual({ kind: "preserved" });
  leave("c2");
  // As when it was saved, and the answer came too late, many times.
  expect(await preserve({ cessation: 3 })).toEqual({ kind: "preserved" });
  expect(changeOf().occurrences[0]!.points.map(({ commit }) => commit)).toEqual(["c1", "e1"]);
  expect(released).toEqual(["S1"]);
});

test("a final question never has the answer of one that did not look at the files", async () => {
  const { leave, preserve, released } = await begin();
  leave("a1", dirty);
  expect(await preserve({ final: false })).toEqual({ kind: "nothing-to-preserve" });
  await expect(preserve()).rejects.toThrow("não foi possível criar o commit de segurança");
  expect(released).toEqual([]);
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
  const { preserve, create, answers, released } = await begin();
  const created = create();
  created.stop();
  await expect(preserve({ nothingRan: true }, created)).rejects.toThrow("the module stopped");
  expect(answers.preserved.size).toBe(0);
  expect(released).toEqual([]);
});

/** The commits, the record with the answer, the release, and the record of it. */
const writesOfAll = 4;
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
    const { writes, leave, preserve, changeOf, released, refs } = await begin();
    leave("c1");
    writes.last = writes.done + last;
    const before = await preserve().catch(() => null);
    expect(before).toEqual(last < writesOfAll ? null : { kind: "preserved" });
    const isOwing = changeOf().left.some(({ isReleased }) => !isReleased);
    expect(isOwing).toBe(last === 2 || last === 3);
    expect(released).toEqual(last > 2 ? ["S1"] : []);
    expect(refs().includes(`refs/units/${w1}/c1`)).toBe(last > 0);

    writes.last = Number.POSITIVE_INFINITY;
    expect(await preserve()).toEqual({ kind: "preserved" });
    expect(changeOf()).toMatchObject({
      occurrences: [{ points: [{ commit: "c1" }] }],
      left: [{ sandbox: "S1", outcome: "preserved", isReleased: true }],
    });
    expect(new Set(released)).toEqual(new Set(["S1"]));
  },
);
