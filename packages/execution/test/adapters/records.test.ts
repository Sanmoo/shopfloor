import { controlledClock } from "@factory/shared/controlled-clock";
import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, onTestFinished, test } from "vitest";
import { recordsIn, runsIn, steps } from "../../src/adapters/records.ts";
import { confirmed } from "../../src/domain/events.ts";
import { finished } from "../finished.ts";
import { invocation, profile, working } from "../invocation.ts";
import { started } from "../started.ts";

const at = "2026-12-30T10:05:00.000Z";

function records() {
  const memory = memoryDatabase(steps);
  const database = memory.open();
  onTestFinished(() => {
    database.close();
    memory.discard();
  });
  const runs = runsIn(database, controlledClock(at));
  runs.create("r1", started);
  return { database, runs, quotas: recordsIn(database) };
}

test("a call may run until its end says that the sandbox answered it", () => {
  const { runs } = records();
  const call = { invocation: "i1", delegation: null, tool: "bash", at };
  runs.update("r1", (run) => run, [
    ...[1, 2, 3].map((number) => ({ kind: "call-started" as const, number, ...call })),
    { kind: "call-ended", invocation: "i1", number: 1, at, mayRun: false },
    { kind: "call-ended", invocation: "i1", number: 2, at, mayRun: true },
  ]);
  const known = { delegation: null, tool: "bash" };
  expect(runs.callsOf("i1")).toEqual([
    { ...known, number: 1, endedAt: at, mayRun: false },
    { ...known, number: 2, endedAt: at, mayRun: true },
    { ...known, number: 3, endedAt: null, mayRun: true },
  ]);
});

test("a message counts once, also when it comes twice, and the change that repeats it is undone", () => {
  const { runs } = records();
  const message = { session: "s1", id: "m1" };
  expect(runs.uncounted([message, { ...message }])).toEqual([message]);
  const count = (allocation: string) =>
    runs.update("r1", (run) => ({ ...run, allocation }), [{ kind: "message-counted", ...message }]);
  count("a1");
  expect(runs.uncounted([message, { ...message, id: "m2" }])).toEqual([{ ...message, id: "m2" }]);
  expect(() => count("a2")).toThrow("UNIQUE");
  expect(runs.find("r1")!.allocation).toBe("a1");
});

test("the last failure for lack of quota holds, for that model of that account", () => {
  const { runs, quotas } = records();
  const { provider, credential, model } = profile;
  const id = { provider, credential, model };
  const first = { failedAt: at, until: "2026-12-30T11:05:00.000Z" };
  runs.update("r1", (run) => run, [{ kind: "quota", ...id, ...first }]);
  expect(quotas.quota(profile)).toEqual(first);
  for (const other of [{ provider: "x" }, { credential: "x" }, { model: "x" }])
    expect(quotas.quota({ ...id, ...other })).toBeUndefined();
  const last = { failedAt: at, until: "2026-12-30T10:30:00.000Z" };
  quotas.keepQuota(profile, last);
  expect(quotas.quota(profile)).toEqual(last);
});

test("the columns say what the document says, also when nobody can read it", () => {
  const { database, runs } = records();
  const columns = () =>
    database.read.one(
      "SELECT unit, is_final, owes_event, has_open_invocation FROM runs WHERE id = 'r1'",
    );
  expect(columns()).toEqual({ unit: "u1", is_final: 0, owes_event: 0, has_open_invocation: 0 });
  runs.update("r1", (run) => working(run));
  expect(columns()).toEqual({ unit: "u1", is_final: 0, owes_event: 0, has_open_invocation: 1 });
  // Only its commands are still to be proved: no agent runs.
  const invocations = [invocation({ goneAt: at, endedAt: at })];
  runs.update("r1", (run) => finished({ ...run, invocations }, "ended"));
  expect(columns()).toEqual({ unit: "u1", is_final: 1, owes_event: 1, has_open_invocation: 0 });
  // Engineering still has to hear of the end.
  runs.update("r1", (run) => confirmed(run, "steering", 1));
  expect(columns()).toMatchObject({ owes_event: 1 });
  runs.update("r1", (run) => confirmed(run, "engineering", 1));
  expect(columns()).toEqual({ unit: "u1", is_final: 1, owes_event: 0, has_open_invocation: 0 });
});

test("what the Installation withholds is kept act by act", () => {
  const { database, runs } = records();
  const technical = recordsIn(database);
  for (const withheld of [
    { start: true, finish: false },
    { start: false, finish: true },
  ]) {
    technical.restrict(withheld);
    runs.update("r1", (run, restriction) => {
      expect(restriction).toEqual(withheld);
      return run;
    });
  }
});

test("a damaged record still cites its sessions", () => {
  const { database, runs } = records();
  expect(runs.citing("digest-1")).toEqual([]);
  database.transaction((db) => db.run(`UPDATE runs SET document = '{"digest-1' WHERE id = 'r1'`));
  expect(runs.citing("digest-1")).toEqual([{ id: "r1", damaged: true }]);
  expect(runs.all()).toEqual([{ id: "r1", damaged: true }]);
});

test("a damaged record says whether an agent of it did not end", () => {
  const { database, runs } = records();
  const damage = () =>
    database.transaction((db) => db.run("UPDATE runs SET document = '{' WHERE id = 'r1'"));
  damage();
  expect(runs.acting()).toEqual([]);
  database.transaction((db) => db.run("DELETE FROM runs"));
  runs.create("r1", working(started));
  damage();
  expect(runs.acting()).toEqual([{ id: "r1", damaged: true }]);
});
