import { setImmediate } from "node:timers/promises";
import type { Around } from "@factory/execution/api/change-around-activity";
import { assert, expect, test } from "vitest";
import type { Change, Point } from "../../src/domain/change.ts";
import { type Checkout, emptySandbox } from "../doubles/workspace.ts";
import { installation, minute, w1, w2 } from "./installation.ts";

const activity = { unit: w1, run: "r1", position: "0", attempt: 1 };
const request: Around = { ...activity, sandbox: "S1", mayModify: true };
const blocked = (code: string, text: string) => ({ kind: "blocked", fact: { code, text } });
const inconclusive = { kind: "inconclusive" };
const ready = (commit: string, other: object = {}) => ({
  kind: "ready",
  checkouts: [{ repository: "acme/app", path: "/workspace/checkout", commit }],
  change: { startCommit: "a1", base: "main", currentCommit: null, hasPullRequest: false },
  recovery: [],
  ...other,
});
const unusable = {
  kind: "sandbox-unusable",
  fact: { code: "work-refused", text: "o ambiente recusou os arquivos do código" },
};
const damaged = blocked("version-damaged", "a versão guardada não está íntegra");

const silence = { troubles: ["silent", "silent", "silent"] } as const;

/** W1 has the Declaration of `a1`, and two sandboxes, without code. */
async function declared(place = installation()) {
  const { sandboxes, sandboxSituation } = place;
  for (const sandbox of ["S1", "S2"]) {
    sandboxes.set(sandbox, emptySandbox());
    sandboxSituation.situations.set(sandbox, { kind: "alive" });
  }
  await place.create().declare({ ...activity, request: 1 });
  return {
    ...place,
    s1: sandboxes.get("S1")!,
    s2: sandboxes.get("S2")!,
    change: (other: Partial<Change>) =>
      void place.changes.set(w1, { ...place.changes.get(w1)!, ...other }),
    /** The tip of `main`, on GitHub. */
    moveTo: (tip: string) => void (place.github.repositories[0]!.branches["main"] = tip),
    /** What an occurrence would leave in the Installation. */
    keep: (...points: readonly (Pick<Point, "commit"> & Partial<Point>)[]) => {
      const change = place.changes.get(w1)!;
      const [occurrence] = change.occurrences;
      const { objects, refs } = place.local.repositories.get(777)!;
      for (const { commit } of points) {
        objects.add(commit);
        refs.set(`refs/units/${w1}/${commit}`, commit);
      }
      const all = points.map((point) => ({ isEmergency: false, refusal: null, ...point }));
      place.changes.set(w1, { ...change, occurrences: [{ ...occurrence!, points: all }] });
    },
  };
}
/** The answer, with the clock at the end of the three steps. */
async function afterSteps<Answer>(
  { clock }: Pick<Awaited<ReturnType<typeof declared>>, "clock">,
  asked: Promise<Answer>,
): Promise<Answer> {
  await clock.advance(2 * minute);
  return await asked;
}

test("the code of the Declaration goes to the sandbox, wherever the target is now", async () => {
  const { create, changes, s1, moveTo, local, github } = await declared();
  moveTo("a2");
  github.isDown = true;

  expect(await create().prepare(request)).toEqual(ready("a1"));

  expect(s1.checkout).toMatchObject({
    branch: "factory/42-9f3a1c2e",
    commit: "a1",
    origin: { main: "a1" },
  });
  expect(changes.get(w1)).toMatchObject({
    startCommit: "a1",
    occurrences: [{ run: "r1", position: "0", mayModify: true, entry: "a1" }],
  });
  expect(local.bundles.size).toBe(0);
});

test("the last Declaration of the attempt counts and, for one that takes the sandbox of another, the one before", async () => {
  const { create, s1, moveTo } = await declared();
  moveTo("a2");
  const { declare, prepare } = create();
  await declare({ ...activity, request: 2 });
  await declare({ ...activity, position: "1", request: 9 });

  const answer = await prepare({ ...request, attempt: 2 });
  expect(answer).toMatchObject({ kind: "ready", change: { startCommit: "a2" } });
  expect(s1.checkout).toMatchObject({ commit: "a2" });
  await expect(prepare({ ...request, run: "r2" })).resolves.toMatchObject({ kind: "ready" });
});

test("without a Declaration, there is nothing to prepare", async () => {
  const { create, changes, sandboxes } = await declared();
  const { prepare } = create();
  await expect(prepare({ ...request, unit: w2 })).rejects.toThrow("got no Declaration");
  await expect(prepare({ ...request, unit: "nobody" })).rejects.toThrow("nobody does not exist");
  expect(changes.get(w2)!.sandboxes).toEqual([]);
  expect(sandboxes.get("S1")!.checkout).toBeNull();
});

test("the same request gives the same answer without the sandbox, and also after the end of the unit", async () => {
  const { create, change, s1, github, local } = await declared();
  const first = await create().prepare(request);
  s1.checkout = null;
  s1.isBroken = true;
  github.isDown = true;
  local.repositories.clear();
  change({ endedAt: "2026-12-26T11:00:00.000Z" });
  expect(await create().prepare(request)).toEqual(first);

  const ended = blocked("unit-ended", "o Trabalho terminou");
  expect(await create().prepare({ ...request, attempt: 2 })).toEqual(ended);
});

test("the next attempt in the same sandbox touches nothing there, and gets the same code", async () => {
  const place = await declared();
  const { create, s1, keep } = place;
  await create().prepare(request);
  s1.checkout!.commit = "c1";
  s1.checkout!.files["pay.ts"] = "of the agent";
  keep({ commit: "c1" });
  const left = structuredClone(s1.checkout);

  expect(await create().prepare({ ...request, attempt: 2 })).toEqual(ready("a1"));
  expect(s1.checkout).toEqual(left);

  // It has nothing to keep if the code is gone, or if its disk is full.
  s1.checkout = null;
  expect(await afterSteps(place, create().prepare({ ...request, attempt: 3 }))).toEqual(unusable);
});

test("another sandbox gets the last good point, also after a refused one, and the agent knows it", async () => {
  const { create, s2, keep, change } = await declared();
  await create().prepare(request);
  keep({ commit: "c1" }, { commit: "x1", refusal: "unrelated-history" });
  change({ loose: ["a1"] });

  const answer = await create().prepare({ ...request, attempt: 2, sandbox: "S2" });
  expect(answer).toMatchObject({ checkouts: [{ commit: "c1" }], change: { startCommit: "a1" } });
  assert(answer.kind === "ready");
  const codes = answer.recovery.map(({ code }) => code);
  expect(codes).toEqual(["restored", "commits-refused", "loose-work"]);
  expect(s2.checkout).toMatchObject({ commit: "c1", origin: { main: "a1" }, loose: ["a1"] });
  const again = await create().prepare({ ...request, attempt: 3, sandbox: "S2" });
  expect(again).toEqual(answer);
});

test("the next activity gets what the one before did, and is in no version, outside the branch", async () => {
  const { create, s2, keep, changes } = await declared();
  await create().prepare(request);
  keep({ commit: "c1" });

  const next = { ...request, position: "1", sandbox: "S2" };
  await create().declare({ ...activity, position: "1", request: 1 });
  const answer = await create().prepare(next);
  expect(answer).toMatchObject({
    checkouts: [{ commit: "a1" }],
    recovery: [{ code: "loose-work" }],
  });
  expect(s2.checkout).toMatchObject({ commit: "a1", loose: ["c1"] });
  expect(changes.get(w1)).toMatchObject({
    loose: ["c1"],
    occurrences: [{ isOpen: false }, { position: "1", isOpen: true }],
  });
});

test.for<{ when: string; leave: (checkout: Checkout) => void; expected: object }>([
  { when: "is as it was", leave: () => {}, expected: ready("a1") },
  {
    when: "is at another commit",
    leave: (checkout) => void (checkout.commit = "c1"),
    expected: unusable,
  },
  {
    when: "has a changed file",
    leave: (checkout) => void (checkout.left = { uncommitted: { total: 1, names: ["pay.ts"] } }),
    expected: unusable,
  },
  {
    when: "has a new file, which it can delete",
    leave: (checkout) => void (checkout.left = { untracked: { total: 1, names: ["log"] } }),
    expected: ready("a1"),
  },
])("the next activity in the same sandbox, whose code $when", async ({ leave, expected }) => {
  const place = await declared();
  const { create, s1 } = place;
  const { prepare } = create();
  await prepare(request);
  leave(s1.checkout!);
  const next = { ...request, position: "1" };
  expect(await afterSteps(place, prepare(next))).toEqual(expected);
});

test("the next activity in the same sandbox, when it does not answer what it has", async () => {
  const place = await declared();
  const { prepare } = place.create();
  await prepare(request);
  // The check is answered, and none of the three readings.
  place.s1.onCheck = () => void place.s1.troubles.push(...silence.troubles);
  expect(await afterSteps(place, prepare({ ...request, position: "1" }))).toMatchObject({
    kind: "blocked",
    fact: { code: "transfer-failed" },
  });
});

test("a point that is not whole goes to no sandbox", async () => {
  const { create, s2, keep, local } = await declared();
  await create().prepare(request);
  keep({ commit: "c1" });
  local.repositories.get(777)!.objects.delete("c1");
  expect(await create().prepare({ ...request, attempt: 2, sandbox: "S2" })).toEqual(damaged);
  expect(s2.checkout).toBeNull();
});

type Place = Awaited<ReturnType<typeof declared>>;
test.for<{
  when: string;
  begin: (place: Place) => void;
  expected: object;
  mend: (place: Place) => void;
}>([
  {
    when: "the sandbox refuses",
    begin: ({ s1 }) => void (s1.isBroken = true),
    expected: unusable,
    mend: ({ s1 }) => void (s1.isBroken = false),
  },
  {
    when: "the sandbox refuses, because it ended",
    begin({ s1, sandboxSituation }) {
      s1.isBroken = true;
      sandboxSituation.situations.set("S1", { kind: "ceased" });
    },
    expected: inconclusive,
    mend: ({ s1 }) => void (s1.isBroken = false),
  },
  {
    when: "the sandbox does not answer, and is alive",
    begin: ({ s1 }) => void s1.troubles.push(...silence.troubles),
    expected: blocked("transfer-failed", "não foi possível enviar o código ao ambiente"),
    mend: () => {},
  },
  {
    when: "the sandbox does not answer, and nobody knows whether it is alive",
    begin({ s1, sandboxSituation }) {
      s1.troubles.push(...silence.troubles);
      sandboxSituation.situations.set("S1", { kind: "verifying" });
    },
    expected: blocked("transfer-failed", "não foi possível enviar o código ao ambiente"),
    mend: () => {},
  },
  {
    when: "the sandbox does not answer, because it ended",
    begin({ s1, sandboxSituation }) {
      s1.troubles.push(...silence.troubles);
      sandboxSituation.situations.set("S1", { kind: "ceased" });
    },
    expected: inconclusive,
    mend: () => {},
  },
  {
    when: "this machine has no room",
    begin: ({ local }) => void (local.bundling = "full"),
    expected: blocked("installation-full", "a Instalação está sem espaço"),
    mend: ({ local }) => void (local.bundling = null),
  },
  {
    when: "a name in the commit is refused by `git`",
    begin: ({ local }) => void (local.bundling = "path-refused"),
    expected: blocked("path-refused", "o Git recusa o nome de um arquivo do commit `a1`"),
    mend: ({ local }) => void (local.bundling = null),
  },
  {
    when: "what came before the commit is damaged",
    begin: ({ local }) => void (local.bundling = "damaged"),
    expected: damaged,
    mend: ({ local }) => void (local.bundling = null),
  },
  {
    when: "`git` does not bundle",
    begin: ({ local }) => void (local.bundling = "failed"),
    expected: inconclusive,
    mend: ({ local }) => void (local.bundling = null),
  },
  {
    when: "`git` does not check",
    begin: ({ local }) => void (local.checking = "failed"),
    expected: inconclusive,
    mend: ({ local }) => void (local.checking = null),
  },
])(
  "what is not ready is not kept, and is tried again: $when",
  async ({ begin, expected, mend }) => {
    const place = await declared();
    begin(place);
    const { prepare } = place.create();
    expect(await afterSteps(place, prepare(request))).toEqual(expected);
    expect(place.answers.ready.size).toBe(0);
    expect(place.local.bundles.size).toBe(0);

    mend(place);
    expect(await afterSteps(place, prepare(request))).toEqual(ready("a1"));
  },
);

test("a transfer is tried at once, after 30 seconds and after 2 minutes", async () => {
  const { clock, create, s1 } = await declared();
  s1.troubles.push("refused", "silent", "silent");
  let answer: unknown;
  // The two last ones: the end of the command before, which does not answer once.
  const asked = create()
    .prepare(request)
    .then((given) => (answer = given));
  const left = async (ms: number) => {
    await clock.advance(ms);
    return s1.troubles.length;
  };
  expect([await left(0), await left(29_999), await left(1)]).toEqual([2, 2, 1]);
  expect([await left(89_999), await left(1)]).toEqual([1, 0]);
  await asked;
  expect(answer).toMatchObject({ kind: "blocked" });
});

test("a command that arrives late never deletes what the agent did", async () => {
  const place = await declared();
  const { clock, create, s1, changes } = place;
  s1.troubles.push("late");
  const asked = create().prepare(request);
  await clock.advance(30_000);
  expect(await asked).toEqual(ready("a1"));
  s1.checkout!.files["pay.ts"] = "of the agent";
  s1.arrive();
  expect(s1.checkout!.files).toHaveProperty("pay.ts");
  expect(changes.get(w1)!.sandboxes).toMatchObject([{ kind: "prepared", sandbox: "S1" }]);
});

test("one that arrives after a fall does not either", async () => {
  const { writes, clock, create, s1 } = await declared();
  s1.troubles.push("late");
  writes.last = writes.done + 3;
  await Promise.all([
    expect(create().prepare(request)).rejects.toThrow("the process fell"),
    clock.advance(30_000),
  ]);

  writes.last = Number.POSITIVE_INFINITY;
  const { arrive } = s1;
  expect(await create().prepare(request)).toEqual(ready("a1"));
  s1.checkout!.files["pay.ts"] = "of the agent";
  arrive();
  expect(s1.checkout!.files).toHaveProperty("pay.ts");
});

test("two that ask for the same sandbox at once are answered in turn, and the code goes once", async () => {
  const { create, writes } = await declared();
  const { prepare } = create();
  const { done } = writes;
  const [first, second, other] = await Promise.all([
    prepare(request),
    prepare(request),
    prepare({ ...request, sandbox: "S2" }),
  ]);
  expect(second).toBe(first);
  expect(other).toEqual(ready("a1"));
  expect(writes.done - done).toBe(8);

  await expect(prepare({ ...request, unit: "nobody" })).rejects.toThrow("does not exist");
  expect(await prepare(request)).toBe(first);
});

test("a unit that ends while the code goes gets no answer that lets an agent work", async () => {
  const { create, change, clock, s1, answers } = await declared();
  s1.troubles.push("silent");
  const asked = create().prepare(request);
  await clock.advance(0);
  change({ endedAt: "2026-12-26T11:00:00.000Z" });
  await clock.advance(30_000);
  expect(await asked).toEqual(blocked("unit-ended", "o Trabalho terminou"));
  expect(answers.ready.size).toBe(0);
});

test("when the module stops, nothing else begins or is recorded, and the next start prepares it", async () => {
  const { create, clock, s1, answers } = await declared();
  s1.troubles.push("silent", "silent");
  const { prepare, stop } = create();
  const asked = prepare(request);
  await clock.advance(0);
  stop();
  expect(await asked).toEqual(inconclusive);
  expect(s1.troubles).toHaveLength(1);
  expect(answers.ready.size).toBe(0);

  s1.troubles.length = 0;
  expect(await create().prepare(request)).toEqual(ready("a1"));
});

test("a repository whose folder is gone comes again, and only the commit of the Declaration serves", async () => {
  const { create, clock, github, local, moveTo } = await declared();
  const again = async () => {
    const { prepare, work } = create();
    const asked = prepare(request);
    await clock.advance(0);
    await work();
    await setImmediate();
    return await asked;
  };
  local.repositories.clear();
  github.isDown = true;
  expect(await create().prepare(request)).toEqual(inconclusive);
  github.isDown = false;

  // The history of the target was written again.
  moveTo("b1");
  expect(await again()).toEqual(damaged);
  local.repositories.clear();
  moveTo("a2");
  expect(await again()).toEqual(ready("a1"));
});

const writesOfAll = 4;
test("a preparation has as many writes as the falls below", async () => {
  const { writes, create } = await declared();
  const { done } = writes;
  await create().prepare(request);
  expect(writes.done - done).toBe(writesOfAll);
});

test.each(Array.from({ length: writesOfAll + 1 }, (_, last) => last))(
  "a fall after %i writes of a preparation: the same commit goes to the sandbox",
  async (last) => {
    const { writes, create, s1, changes, answers, local, moveTo } = await declared();
    writes.last = writes.done + last;
    const before = await create()
      .prepare(request)
      .catch(() => null);
    expect(before).toEqual(last < writesOfAll ? null : ready("a1"));

    writes.last = Number.POSITIVE_INFINITY;
    moveTo("a2");
    expect(await create().prepare(request)).toEqual(ready("a1"));
    expect(s1.checkout).toMatchObject({ commit: "a1", origin: { main: "a1" } });
    expect(changes.get(w1)).toMatchObject({ startCommit: "a1", sandboxes: [{ kind: "prepared" }] });
    expect(changes.get(w1)!.occurrences).toHaveLength(1);
    expect(answers.ready.size).toBe(1);
    expect(local.bundles.size).toBe(0);
  },
);
