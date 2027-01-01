import { controlledClock } from "@factory/shared/controlled-clock";
import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, test, type TestContext } from "vitest";
import { failures } from "@factory/shared/work-loop";
import {
  answersIn,
  changesIn,
  commentsIn,
  cycleIn,
  publicationsIn,
  pullRequestsIn,
  receiptsIn,
  steps,
} from "../../src/adapters/records.ts";
import type { Receipt } from "../../src/application/ports.ts";
import type { Episode } from "../../src/domain/change.ts";
import { type Comment, noComment } from "../../src/domain/comment.ts";
import { nothing, settled } from "../../src/domain/episode.ts";
import { newMerge } from "../../src/domain/merge.ts";
import {
  attempted,
  looked,
  newPublication,
  type Publication,
  told,
} from "../../src/domain/publication.ts";

const change = {
  asked: { definition: "acme/factory-definition@1", target: "app", ticketSlug: "42", footer: "" },
  repository: "acme/app",
  base: "main",
  branch: "factory/42-9f3a1c2e",
  openPullRequestAs: "draft",
  environment: { from: "target" },
  identity: null,
  startCommit: null,
  versions: [],
  loose: [],
  occurrences: [],
  sandboxes: [],
  left: [],
  looks: [],
  episodes: [],
  debts: [],
  overRuns: [],
  endedAt: null,
} as const;

function databaseFor(t: TestContext) {
  const memory = memoryDatabase(steps);
  const database = memory.open();
  t.onTestFinished(() => {
    database.close();
    memory.discard();
  });
  return database;
}

test("the database itself refuses the same branch twice in a repository", (t) => {
  const database = databaseFor(t);
  const changes = changesIn(database, controlledClock("2026-12-26T10:00:00.000Z"));
  changes.create("9f3a1c2e-1", change);

  const twin = { ...change, repository: "acme/App" };
  expect(() => changes.create("9f3a1c2e-2", twin)).toThrow("UNIQUE");
  expect(changes.find("9f3a1c2e-2")).toBeUndefined();
});

test("the last Declaration is of the attempt or of one before it, in the same occurrence", (t) => {
  const answers = answersIn(databaseFor(t));
  const activity = { unit: "9f3a1c2e-1", run: "r1", position: "0", attempt: 2 };
  expect(answers.lastDeclaredIn(activity)).toBeUndefined();
  answers.keepDeclared({ ...activity, attempt: 1, request: 11 }, "of the attempt before");
  answers.keepDeclared({ ...activity, attempt: 3, request: 12 }, "of a later attempt");
  answers.keepDeclared({ ...activity, position: "1", request: 13 }, "of another occurrence");
  answers.keepDeclared({ ...activity, run: "r2", request: 14 }, "of another run");
  answers.keepDeclared({ ...activity, unit: "0b1c2d3e-2", request: 15 }, "of another unit");
  expect(answers.lastDeclaredIn(activity)).toBe("of the attempt before");

  answers.keepDeclared({ ...activity, request: 10 }, "of the last request");
  answers.keepDeclared({ ...activity, request: 9 }, "of an earlier request");
  expect(answers.lastDeclaredIn(activity)).toBe("of the last request");
});

test("the answer of a preparation, of a delivery or of a preservation is kept with the change, or neither is", (t) => {
  const database = databaseFor(t);
  const changes = changesIn(database, controlledClock("2026-12-26T10:00:00.000Z"));
  const answers = answersIn(database);
  const unit = "9f3a1c2e-1";
  const request = { unit, run: "r1", position: "0", attempt: 1, sandbox: "S1" };
  const ready = { kind: "ready", checkouts: [], change: null, recovery: [] } as const;
  const startAt = (startCommit: string) =>
    changes.update(unit, (current) => ({ ...current, startCommit }), { request, ready });
  changes.create(unit, change);

  startAt("a1");
  expect(answers.readyIn(request)).toEqual(ready);
  expect(answers.readyIn({ ...request, sandbox: "S2" })).toBeUndefined();
  expect(() => startAt("a2")).toThrow("UNIQUE");
  expect(changes.find(unit)).toMatchObject({ startCommit: "a1" });

  const delivery = { unit, run: "r1", position: "0", attempt: 1, delivery: 1 };
  const inspected = { kind: "correctable", reasons: [{ code: "x", text: "y" }] } as const;
  const judge = () => changes.update(unit, (current) => current, { request: delivery, inspected });
  judge();
  expect(answers.inspectedIn(delivery)).toEqual(inspected);
  expect(answers.inspectedIn({ ...delivery, delivery: 2 })).toBeUndefined();
  expect(answers.inspectedIn({ ...delivery, attempt: 2 })).toBeUndefined();
  expect(judge).toThrow("UNIQUE");

  const asked = { unit, run: "r1", position: "0", attempt: 1, cessation: 1 };
  const save = (isOwed: boolean, cessation: number) =>
    changes.update(
      unit,
      (current) => ({
        ...current,
        debts: isOwed ? [{ sandbox: "S1", act: "release" }] : [],
      }),
      { request: { ...asked, cessation }, outcome: "preserved" },
    );
  const owing = () => database.read.one("SELECT is_owing FROM changes")!["is_owing"];
  expect(owing()).toBe(0);
  save(true, 1);
  expect(answers.preservedIn(asked)).toBe("preserved");
  expect(answers.preservedIn({ ...asked, cessation: 2 })).toBeUndefined();
  expect(owing()).toBe(1);
  expect(() => save(false, 1)).toThrow("UNIQUE");
  expect(owing()).toBe(1);
  // One that cannot be read owes nothing that anybody can pay.
  changes.create("0b1c2d3e-2", {
    ...change,
    branch: "factory/43",
    debts: [{ sandbox: "S2", act: "release" }],
  });
  database.transaction((db) => db.run("UPDATE changes SET document = 'x' WHERE id = '0b1c2d3e-2'"));
  expect(changes.owing()).toEqual([{ unit, change: changes.find(unit) }]);
  save(false, 2);
  expect(owing()).toBe(0);
  expect(changes.owing()).toEqual([]);

  const call = { unit, run: "r1", position: "0", attempt: 1, call: "i1/1" };
  const told = { kind: "answered", text: "x" } as const;
  changes.update(unit, (current) => current, { request: call, told });
  expect(answers.toldIn(call)).toEqual(told);
  expect(answers.toldIn({ ...call, call: "i1/2" })).toBeUndefined();
});

test("an episode that ends takes its failures with it, and no other ones", (t) => {
  const database = databaseFor(t);
  const changes = changesIn(database, controlledClock("2026-12-26T10:00:00.000Z"));
  const at = "2026-12-26T10:00:00.000Z";
  const { commits: atRisk, ...others } = nothing;
  const episode = (id: string): Episode => ({
    ...others,
    id,
    sandbox: id,
    isOpen: true,
    openedAt: at,
    lastTriedAt: at,
    cause: { code: "x", text: "x" },
    atRisk,
    isActive: false,
    discardedBy: null,
    askedBy: "1-c1",
  });
  changes.create("w1", { ...change, episodes: [episode("e1"), episode("e2")] });
  database.transaction((db) => {
    for (const id of ["e1", "e2"])
      db.run(
        `INSERT INTO failures (object, operation, times, first_at, next_at, message)
         VALUES (?, 'preserve-again', 1, ?, ?, 'x')`,
        `episode/${id}`,
        at,
        at,
      );
  });
  changes.update("w1", (current) => ({ ...current, loose: ["c1"] }));
  expect(failures(database)).toHaveLength(2);
  changes.update("w1", (current) => settled(current, "e1"));
  expect(failures(database)).toMatchObject([{ object: "episode/e2" }]);
});

test("a publication is open until it has an end, and takes its failures with it", (t) => {
  const database = databaseFor(t);
  const publications = publicationsIn(database, controlledClock("2026-12-26T10:00:00.000Z"));
  const asked = { attempt: 1, request: 1, version: "c1", title: null, body: null, show: [] };
  const at = "2026-12-26T10:00:00.000Z";
  const [one, other, third] = ["1", "2", "3"].map((position) =>
    newPublication({ unit: position === "3" ? "w2" : "w1", run: "r1", position }, asked, at),
  ) as [Publication, Publication, Publication];
  for (const each of [one, other, third]) publications.create(each);
  expect(() => publications.create(one)).toThrow("UNIQUE");
  expect(publications.ofUnit("w1")).toEqual([one, other]);
  expect(publications.goingOn()).toEqual(["w1/r1/1", "w1/r1/2", "w2/r1/3"]);

  database.transaction((db) => {
    for (const { unit, position } of [one, other])
      db.run(
        `INSERT INTO failures (object, operation, times, first_at, next_at, message)
         VALUES (?, 'advance', 1, ?, ?, 'x')`,
        `publication/${unit}/r1/${position}`,
        at,
        at,
      );
  });
  publications.update("w1/r1/1", (current) => attempted(current, at, null));
  expect(failures(database)).toHaveLength(2);
  const pullRequest = { number: 7, node: "PR_7", url: "https://x", state: "open" } as const;
  const linked = { kind: "linked", branch: "factory/42", pullRequest } as const;
  publications.update("w1/r1/1", (current) => looked(current, 0, linked, at));
  // Execution still has to be told.
  expect(publications.goingOn()).toHaveLength(3);
  expect(failures(database)).toHaveLength(2);
  publications.update("w1/r1/1", told);
  expect(publications.goingOn()).toEqual(["w1/r1/2", "w2/r1/3"]);
  expect(failures(database)).toMatchObject([{ object: "publication/w1/r1/2" }]);

  // One that cannot be read holds only its unit, where nobody knows what is confirmed.
  database.transaction((db) =>
    db.run("UPDATE publications SET document = 'x' WHERE id = 'w1/r1/2'"),
  );
  expect(publications.goingOn()).toEqual(["w2/r1/3"]);
  expect(publications.damaged()).toEqual(["w1"]);
  expect(() => publications.ofUnit("w1")).toThrow("the document of w1/r1/2 cannot be read");
  expect(publications.readOfUnit("w1")).toBe("damaged");
  expect(publications.ofUnit("w2")).toEqual([third]);
  expect(publications.readOfUnit("w2")).toEqual([third]);
});

test("no two units have the same pull request", (t) => {
  const database = databaseFor(t);
  const pullRequests = pullRequestsIn(database, controlledClock("2026-12-26T10:00:00.000Z"));
  const linked = {
    number: 7,
    node: "PR_7",
    url: "https://x",
    state: "open",
    readAt: null,
    merge: null,
  } as const;
  expect(pullRequests.read("w1")).toBeUndefined();
  for (const unit of ["w1", "w2"]) pullRequests.save(unit, { tip: "c1", linked: null });
  pullRequests.save("w1", { tip: "c1", linked });
  expect(() => pullRequests.save("w2", { tip: "c1", linked })).toThrow("UNIQUE");
  expect(pullRequests.find("w1")).toEqual({ tip: "c1", linked });
  expect(pullRequests.read("w1")).toEqual({ tip: "c1", linked });

  database.transaction((db) => db.run("UPDATE pull_requests SET document = 'x' WHERE id = 'w1'"));
  expect(pullRequests.read("w1")).toBe("damaged");
  expect(pullRequests.damaged()).toEqual(["w1"]);
  expect(() => pullRequests.find("w1")).toThrow("the document of w1 cannot be read");
  expect(pullRequests.find("w2")).toEqual({ tip: "c1", linked: null });
});

test("the ones that a cycle reads are of a unit that goes on, or were merged, until the outcome, and have a record that can be read", (t) => {
  const database = databaseFor(t);
  const clock = controlledClock("2026-12-26T10:00:00.000Z");
  const changes = changesIn(database, clock);
  const pullRequests = pullRequestsIn(database, clock);
  const endedAt = "2026-12-26T09:00:00.000Z";
  const units = {
    "goes on": { repository: "acme/Shop" },
    merged: { merge: {} },
    "ended, and not told": { endedAt, merge: { outcome: "integrated" } },
    told: { merge: { outcome: "integrated-elsewhere", isTold: true } },
    closed: { state: "closed", repository: "acme/a" },
    "ended, and open": { endedAt },
    "ended, and merged": { endedAt, merge: {} },
    "only the branch": { node: null },
    damaged: { merge: {} },
  } as const;
  for (const [unit, other] of Object.entries(units)) {
    const { node, ...rest } = { node: `PR of ${unit}`, ...other };
    const { state = "open", merge, ...work } = { state: undefined, merge: undefined, ...rest };
    changes.create(unit, { ...change, branch: unit, ...work });
    const known = {
      state: merge ? "merged" : state,
      merge: merge ? { ...newMerge(endedAt), ...merge } : null,
    } as const;
    const linked = node === null ? null : { number: 1, node, url: "x", readAt: null, ...known };
    pullRequests.save(unit, { tip: "c1", linked });
  }
  database.transaction((db) =>
    db.run("UPDATE pull_requests SET document = 'x' WHERE id = 'damaged'"),
  );
  const followed = (unit: string, repository = "acme/app") => ({
    unit,
    node: `PR of ${unit}`,
    repository,
  });
  // The ones of a repository together.
  expect(pullRequests.followed()).toEqual([
    followed("closed", "acme/a"),
    followed("ended, and merged"),
    followed("merged"),
    followed("goes on", "acme/shop"),
  ]);
  expect(pullRequests.unsettled().toSorted()).toEqual([
    "ended, and merged",
    "ended, and not told",
    "merged",
  ]);
});

test("once Steering knows the outcome, nothing of the merge is left to do, nor its failures", (t) => {
  const database = databaseFor(t);
  const pullRequests = pullRequestsIn(database, controlledClock("2026-12-26T10:00:00.000Z"));
  const at = "2026-12-26T10:00:00.000Z";
  database.transaction((db) =>
    db.run(
      `INSERT INTO failures (object, operation, times, first_at, next_at, message)
       VALUES ('unit/w1', 'deliver-integration', 1, ?, ?, 'x')`,
      at,
      at,
    ),
  );
  const linked = { number: 7, node: "PR_7", url: "x", state: "merged", readAt: at } as const;
  const save = (isTold: boolean) => {
    const merge = { ...newMerge(at), outcome: "integrated", isTold } as const;
    pullRequests.save("w1", { tip: "c1", linked: { ...linked, merge } });
    return [pullRequests.unsettled(), failures(database).length];
  };
  expect(save(false)).toEqual([["w1"], 1]);
  expect(save(true)).toEqual([[], 0]);
});

test("the comments to look at are of a unit that goes on, or that ended and did not rest with what is known now", (t) => {
  const database = databaseFor(t);
  const clock = controlledClock("2026-12-26T10:00:00.000Z");
  const [changes, pullRequests, comments] = [
    changesIn(database, clock),
    pullRequestsIn(database, clock),
    commentsIn(database, clock),
  ];
  const at = "2026-12-26T09:00:00.000Z";
  const over = { endedAt: at } as const;
  const without = { rest: "without-outcome" } as const;
  const known = { outcome: "integrated" } as const;
  const units: Record<string, { work?: object; merge?: object; comment?: Partial<Comment> }> = {
    "goes on, and nothing was written": {},
    "goes on": { comment: {} },
    "ended, and nobody kept its end": { work: over },
    "ended, and something is left": { work: over, comment: {} },
    "ended, and rests": { work: over, comment: without },
    "ended, and was merged somewhere": { work: over, merge: {}, comment: without },
    "ended, and the outcome came after": { work: over, merge: known, comment: without },
    "ended, and the outcome was told": {
      work: over,
      merge: { ...known, isTold: true },
      comment: without,
    },
    "rests with the outcome": { work: over, merge: known, comment: { rest: "with-outcome" } },
    "its comment is damaged": { comment: {} },
    "its pull request is damaged": {},
    "its Change is damaged": {},
  };
  for (const [unit, { work, merge, comment }] of Object.entries(units)) {
    changes.create(unit, { ...change, branch: unit, ...work });
    const seen = merge ? { ...newMerge(at), ...merge } : null;
    const state = merge ? "merged" : "open";
    const linked = { number: 1, node: unit, url: "x", readAt: null, state, merge: seen } as const;
    pullRequests.save(unit, { tip: "c1", linked });
    if (comment) comments.save(unit, { ...noComment, ...comment });
  }
  changes.create("without a pull request", { ...change, branch: "x" });
  comments.save("without a pull request", noComment);
  database.transaction((db) => {
    for (const [table, unit] of [
      ["comments", "its comment is damaged"],
      ["pull_requests", "its pull request is damaged"],
      ["changes", "its Change is damaged"],
    ])
      db.run(`UPDATE ${table} SET document = 'x' WHERE id = ?`, unit!);
  });
  expect(comments.unsettled().toSorted()).toEqual([
    "ended, and something is left",
    "ended, and the outcome came after",
    "ended, and the outcome was told",
    "goes on",
    "goes on, and nothing was written",
  ]);
  expect(comments.damaged()).toEqual(["its comment is damaged"]);
  expect(comments.read("its comment is damaged")).toBe("damaged");
  expect(comments.read("goes on")).toEqual(noComment);
  expect(comments.read("nobody")).toBeUndefined();
});

test("a comment that rests takes its failures with it", (t) => {
  const database = databaseFor(t);
  const comments = commentsIn(database, controlledClock("2026-12-26T10:00:00.000Z"));
  database.transaction((db) =>
    db.run(
      `INSERT INTO failures (object, operation, times, first_at, next_at, message)
       VALUES ('comment/w1', 'write', 1, 'x', '2026-12-26T10:00:00Z', 'x')`,
    ),
  );
  comments.save("w1", noComment);
  expect(failures(database)).toHaveLength(1);
  comments.save("w1", { ...noComment, rest: "with-outcome" });
  expect(failures(database)).toEqual([]);
});

test("the last cycle, with what failed in it", (t) => {
  const cycles = cycleIn(databaseFor(t));
  expect(cycles.find()).toEqual({
    startedAt: null,
    trouble: null,
    apart: {},
    division: null,
  });
  const trouble = { failures: 2, retryAt: "2026-12-26T10:02:00.000Z" };
  for (const cycle of [
    {
      startedAt: "2026-12-26T10:00:00.000Z",
      trouble,
      apart: { "acme/app": trouble },
      division: null,
    },
    { startedAt: "2026-12-26T10:01:00.000Z", trouble: null, apart: {}, division: trouble },
  ]) {
    cycles.save(cycle);
    expect(cycles.find()).toEqual(cycle);
  }
});

test("what a command asks for is recorded with its receipt, or neither is", (t) => {
  const database = databaseFor(t);
  const clock = controlledClock("2026-12-26T10:00:00.000Z");
  const receipts = receiptsIn(database);
  const changes = changesIn(database, clock);
  const publications = publicationsIn(database, clock);
  const pullRequests = pullRequestsIn(database, clock);
  const comments = commentsIn(database, clock);
  const asked = { attempt: 1, request: 1, version: "c1", title: null, body: null, show: [] };
  const publication = newPublication({ unit: "w1", run: "r1", position: "1" }, asked, "x");
  changes.create("w1", change);
  publications.create(publication);
  pullRequests.save("w1", { tip: null, linked: null });
  comments.save("w1", noComment);
  const acts: Record<string, [read: () => unknown, ask: (receipt: Receipt) => void]> = {
    changes: [
      () => changes.find("w1"),
      (receipt) => changes.update("w1", () => ({ ...change, loose: ["c1"] }), { receipt }),
    ],
    publications: [
      () => publications.find("w1/r1/1"),
      (receipt) => publications.update("w1/r1/1", (one) => ({ ...one, isToCheck: true }), receipt),
    ],
    "pull requests": [
      () => pullRequests.find("w1"),
      (receipt) => pullRequests.save("w1", { tip: "c1", linked: null }, receipt),
    ],
    comments: [
      () => comments.find("w1"),
      (receipt) => comments.save("w1", { ...noComment, isToCheck: true }, receipt),
    ],
  };
  const fall =
    "CREATE TRIGGER fall BEFORE INSERT ON receipts BEGIN SELECT RAISE(ABORT, 'fell'); END";
  for (const [act, [read, ask]] of Object.entries(acts)) {
    const receipt = { id: `1-${act}`, at: "x", author: "ana", act, input: { unit: "w1" } };
    const before = read();
    database.transaction((db) => db.run(fall));
    expect(() => ask(receipt)).toThrow("fell");
    database.transaction((db) => db.run("DROP TRIGGER fall"));
    expect([read(), receipts.given(receipt)]).toEqual([before, undefined]);
    ask(receipt);
    expect(read()).not.toEqual(before);
    expect(receipts.given(receipt)).toEqual({ kind: "accepted" });
  }
});
