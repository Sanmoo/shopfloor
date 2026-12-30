import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { textOf } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import { expect, test } from "vitest";
import { createWaiting } from "../../src/adapters/waiting.ts";
import { createBringTarget } from "../../src/application/bring-target.ts";
import { createCopies } from "../../src/application/copies.ts";
import type { Change } from "../../src/domain/change.ts";
import type { Repository } from "../../src/domain/repository.ts";
import { type GitHubState, targetsIn } from "../doubles/github.ts";
import { changesInMemory, repositoriesInMemory } from "../doubles/records.ts";
import { type Graph, localRepositoriesInMemory, type LocalState } from "../doubles/repositories.ts";
import { endless } from "../doubles/writes.ts";

const graph: Graph = new Map([
  ["a1", { parents: [] }],
  ["a2", { parents: ["a1"] }],
]);
const w1 = "9f3a1c2e-1";
const w2 = "0b1c2d3e-2";
const kept = (commit: string) => ({ kind: "kept", commit });
const inconclusive = { kind: "inconclusive" };
const copyFailed = {
  kind: "blocked",
  cause: {
    code: "copy-failed",
    text: "não foi possível copiar o repositório para a Instalação",
  },
};
const minute = 60_000;

/** W1 and W2 start from `main`, of `acme/app`, whose tip is `a1`. The Installation does not have the repository. */
function installation() {
  const clock = controlledClock("2026-12-26T10:00:00.000Z");
  const writes = endless();
  const github: GitHubState = {
    repositories: [{ number: 777, node: "R_777", name: "acme/app", branches: { main: "a1" } }],
    isDown: false,
  };
  const change: Change = {
    asked: { definition: "acme/factory-definition@1", target: "app", ticketSlug: "42", footer: "" },
    repository: "acme/app",
    base: "main",
    branch: "factory/42-9f3a1c2e",
    openPullRequestAs: "draft",
    environment: { from: "target" },
    identity: null,
    endedAt: null,
  };
  const changes = new Map([
    [w1, change],
    [w2, { ...change, branch: "factory/43-0b1c2d3e" }],
  ]);
  const records = new Map<number, Repository>();
  const local: LocalState = {
    repositories: new Map(),
    troubles: [],
    wait: async () => {},
    copies: 0,
  };
  const operatingCondition = operatingConditionStandIn();

  /** Another process, over the same records. */
  function create() {
    const stopping = new AbortController();
    const doubles = {
      changes: changesInMemory(changes, writes),
      records: repositoriesInMemory(records, writes),
      repositories: localRepositoriesInMemory(graph, github, local, writes),
    };
    const copies = createCopies({
      ...doubles,
      operatingCondition,
      now: () => textOf(clock.now()),
      endsWithin: createWaiting(clock, stopping.signal),
      wake: () => {},
    });
    const bringTarget = createBringTarget({
      ...doubles,
      targets: targetsIn(github),
      copies,
      stopping: stopping.signal,
    });
    /** What the loop does in one look. */
    async function work() {
      const plans = copies.objects().map((object) => copies.plan(object, clock.now()));
      const due = plans.flatMap((plan) => plan.due);
      return await Promise.all(due.map(({ run }) => run(stopping.signal)));
    }
    return {
      bringTarget,
      work,
      /** The next try of the copy, which is not before this. */
      next: () => copies.objects().map((object) => copies.plan(object, clock.now()).next),
      /** Asks, lets the loop look once, and answers. */
      ask: async (unit: string) => {
        const [answer] = await Promise.all([bringTarget(unit), clock.advance(0).then(work)]);
        return answer;
      },
    };
  }
  return { clock, writes, github, changes, records, local, operatingCondition, create };
}

test("two Works that ask at the same time share one copy", async () => {
  const { local, create } = installation();
  const { ask, bringTarget } = create();

  const answers = await Promise.all([bringTarget(w2), ask(w1)]);

  expect(answers).toEqual([kept("a1"), kept("a1")]);
  expect(local.copies).toBe(1);
  expect([...local.repositories.get(777)!.refs.keys()].toSorted()).toEqual([
    "refs/targets/main",
    `refs/units/${w2}/a1`,
    `refs/units/${w1}/a1`,
  ]);
});

test("the tip of a target that already has a copy comes without another one", async () => {
  const { github, local, create } = installation();
  const { ask, bringTarget } = create();
  await ask(w1);

  github.repositories[0]!.branches["main"] = "a2";
  expect(await bringTarget(w2)).toEqual(kept("a2"));
  expect(local.copies).toBe(1);

  local.troubles.push({ kind: "failed" });
  expect(await bringTarget(w2)).toEqual(inconclusive);
});

test("a copy that fails is repeated, and from the third time on it is the team that has to know", async () => {
  const { clock, records, local, create } = installation();
  const { ask, work, next } = create();
  const inSeconds = (seconds: number) => [clock.now().add({ seconds })];
  local.troubles.push(...Array<{ kind: "failed" }>(5).fill({ kind: "failed" }));

  expect(await ask(w1)).toEqual(inconclusive);
  expect(next()).toEqual(inSeconds(60));
  await clock.advance(1 * minute);
  expect(await ask(w1)).toEqual(inconclusive);
  expect(next()).toEqual(inSeconds(120));
  await clock.advance(2 * minute);
  expect(await ask(w1)).toEqual(copyFailed);
  expect(next()).toEqual(inSeconds(240));
  expect(local.copies).toBe(0);

  // It goes on alone, and who asks next does not wait for the 8 minutes.
  await clock.advance(4 * minute);
  await work();
  expect(next()).toEqual(inSeconds(480));
  expect(records.get(777)!.pending).toMatchObject({ failures: 4 });
  expect(await ask(w2)).toEqual(inconclusive);
  expect(records.get(777)!.pending).toMatchObject({ failures: 1 });
  await clock.advance(1 * minute);
  expect(await ask(w2)).toEqual(kept("a1"));
  expect(records.get(777)!.pending).toBeNull();
});

test("a copy that failed three times with nobody waiting still tells the next one who asks", async () => {
  const { clock, local, create } = installation();
  const { ask, bringTarget, work } = create();
  local.troubles.push({ kind: "failed" }, { kind: "failed" }, { kind: "failed" });
  await ask(w1);
  for (const minutes of [1, 2]) {
    await clock.advance(minutes * minute);
    await work();
  }

  expect(await bringTarget(w1)).toEqual(copyFailed);
  expect(await ask(w1)).toEqual(kept("a1"));
});

test("two Works that wait for the third failure both know it", async () => {
  const { clock, local, create } = installation();
  const { ask, bringTarget } = create();
  local.troubles.push({ kind: "failed" }, { kind: "failed" }, { kind: "failed" });
  await ask(w1);
  await clock.advance(1 * minute);
  await ask(w1);
  await clock.advance(2 * minute);

  const answers = await Promise.all([bringTarget(w2), ask(w1)]);

  expect(answers).toEqual([copyFailed, copyFailed]);
});

test("who asks waits for a slow copy for 60 s, and finds it when it asks again", async () => {
  const { clock, local, create } = installation();
  const { ask, bringTarget } = create();
  const gate = Promise.withResolvers<void>();
  local.wait = () => gate.promise;
  const answer = ask(w1);
  const answered: unknown[] = [];
  const first = bringTarget(w2).then((each) => answered.push(each));

  await clock.advance(1 * minute - 1);
  expect(answered).toEqual([]);
  await clock.advance(1);
  await first;
  expect(answered).toEqual([inconclusive]);

  gate.resolve();
  expect(await answer).toEqual(inconclusive);
  expect(await bringTarget(w1)).toEqual(kept("a1"));
});

test("the branch that is copied is the one of the last reading: another may not exist any more", async () => {
  const { clock, github, local, changes, create } = installation();
  changes.set(w2, { ...changes.get(w2)!, base: "release" });
  github.repositories[0]!.branches["release"] = "a2";
  const { ask } = create();
  local.troubles.push({ kind: "failed" });
  await ask(w2);

  delete github.repositories[0]!.branches["release"];
  await clock.advance(1 * minute);
  expect(await ask(w1)).toEqual(kept("a1"));
});

test("a limit of GitHub, a stop and a clock that goes back are not failures", async () => {
  const { clock, records, local, operatingCondition, create } = installation();
  const { bringTarget, work, next } = create();
  operatingCondition.isStopping = true;
  const answer = bringTarget(w1);
  await clock.advance(0);
  expect(await work()).toEqual([{ waitSeconds: 60 }]);

  operatingCondition.isStopping = false;
  local.troubles.push({ kind: "limited", retryAt: "2026-12-26T10:05:00.000Z" });
  expect(await work()).toEqual([{ waitSeconds: 300 }]);
  expect(records.get(777)!.pending).toMatchObject({ failures: 0 });

  local.troubles.push({ kind: "failed" });
  await work();
  expect(await answer).toEqual(inconclusive);
  clock.set("2026-12-26T09:00:00.000Z");
  expect(next()).toEqual([undefined]);
  await work();
  expect(records.get(777)!.pending).toBeNull();
});

test("each line of what GitHub says of the target has its answer", async () => {
  const { github, changes, records, create } = installation();
  const { bringTarget } = create();
  const target = github.repositories[0]!;

  github.isDown = true;
  expect(await bringTarget(w1)).toEqual(inconclusive);
  github.isDown = false;

  changes.set(w1, { ...changes.get(w1)!, base: `feito\`s${"x".repeat(300)}` });
  expect(await bringTarget(w1)).toEqual({
    kind: "blocked",
    cause: { code: "target-missing", text: `a branch \`feitos${"x".repeat(194)}\` não existe` },
  });

  github.repositories = [];
  expect(await bringTarget(w1)).toEqual({
    kind: "blocked",
    cause: { code: "no-access", text: "a Factory não tem acesso ao repositório" },
  });
  github.repositories = [target];
  expect(records.size).toBe(0);
  await expect(bringTarget("nobody")).rejects.toThrow("the unit nobody does not exist");
});

const writesOfAll = 6;
test("the first copy has as many writes as the falls below", async () => {
  const { writes, create } = installation();
  await create().ask(w1);
  expect(writes.done).toBe(writesOfAll);
});

test.each(Array.from({ length: writesOfAll + 1 }, (_, last) => last))(
  "a fall after %i writes of the first copy loses nothing, and does not copy twice",
  async (last) => {
    const { clock, writes, records, local, create } = installation();
    writes.last = last;
    const before = create().ask(w1);
    await Promise.allSettled([before, clock.advance(0).then(() => clock.advance(1 * minute))]);
    expect(writes.done).toBe(last);
    // The repository is there before the records say so, which is the fifth write.
    expect(local.copies).toBe(last < 4 ? 0 : 1);

    writes.last = Number.POSITIVE_INFINITY;
    const { work, ask } = create();
    // The loop alone ends what somebody had asked for.
    await work();
    expect(local.copies).toBe(last < 3 ? 0 : 1);
    expect(await ask(w1)).toEqual(kept("a1"));
    expect(local.copies).toBe(1);
    expect(records.get(777)).toEqual({
      number: 777,
      node: "R_777",
      name: "acme/app",
      pending: null,
    });
    expect(local.repositories.get(777)!.refs.get(`refs/units/${w1}/a1`)).toBe("a1");
  },
);
