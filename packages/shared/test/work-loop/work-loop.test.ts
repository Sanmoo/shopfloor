import { afterEach, beforeEach, expect, test } from "vitest";
import { controlledClock } from "../../src/controlled-clock/index.ts";
import { createRegion } from "../../src/region/index.ts";
import { urgent } from "../../src/retry/index.ts";
import { memoryDatabase, type Database, type MemoryDatabase } from "../../src/sqlite/index.ts";
import {
  failures,
  failuresTable,
  forget,
  renew,
  startWorkLoop,
  type Failure,
  type Operation,
  type Plan,
} from "../../src/work-loop/index.ts";

const seconds = 1000;
const minutes = 60 * seconds;
const hours = 60 * minutes;

let records: MemoryDatabase;
let db: Database;
let clock: ReturnType<typeof controlledClock>;
/** What the module has to do: the plan of each object. */
let plans: Record<string, (now: Temporal.Instant) => Plan>;
/** What ran, with the second in which it began. */
let ran: [string, number][];
let logged: string[];
beforeEach(() => {
  records = memoryDatabase([failuresTable]);
  db = records.open();
  clock = controlledClock("2026-12-24T10:00:00.000Z");
  plans = {};
  ran = [];
  logged = [];
});
afterEach(() => {
  db.close();
  records.discard();
});

const startLoop = (changes: Partial<Parameters<typeof startWorkLoop>[0]> = {}) =>
  startWorkLoop({
    objects: () => Object.keys(plans),
    plan: (object, now) => plans[object]!(now),
    database: db,
    clock,
    log: ({ code, object, operation, error }) =>
      logged.push([code, object, operation, error].join(" ")),
    ...changes,
  });
/** The loop that was running stays on a clock that nobody moves any more. The seconds begin again. */
function crash(downtime: number) {
  clock = controlledClock(clock.now().add({ milliseconds: downtime }).toString());
  ran = [];
}
const operation = (
  name: string,
  work: Operation["run"] = async () => {},
  rest: Partial<Operation> = {},
): Operation => ({
  name,
  mark: "1",
  ...rest,
  async run(signal) {
    ran.push([name, clock.elapsed() / seconds]);
    return await work(signal);
  },
});
const broken = async (): Promise<void> => {
  throw new Error("broken");
};
const timesOf = () =>
  failures(db).map(({ object, operation, times }) => [object, operation, times]);
/** What `failures` does not show. */
const notices = () => db.read.all("SELECT * FROM failures WHERE operation LIKE '%/exhausted'");
const secondsOf = (name: string) => ran.filter(([other]) => other === name).map(([, at]) => at);

test("eight deliveries, with marks from 1 to 8, go one after the other, without wait or failure", async () => {
  let delivered = 0;
  const deliver = async () => void (delivered += 1);
  plans = {
    E8: () => ({
      due: delivered < 8 ? [operation("deliver", deliver, { mark: String(delivered + 1) })] : [],
    }),
  };
  startLoop();
  await clock.advance(0);

  expect(secondsOf("deliver")).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  expect(delivered).toBe(8);
  expect(logged).toEqual([]);
});

test("one operation of each object at a time, and different objects go together", async () => {
  const done = new Set<string>();
  const slow = (name: string) =>
    operation(name, async () => {
      await clock.sleep(10 * seconds);
      done.add(name);
    });
  const [a1, a2, b1] = [slow("a1"), slow("a2"), slow("b1")];
  const due = (...all: Operation[]) => all.filter(({ name }) => !done.has(name));
  plans = { a: () => ({ due: due(a1, a2) }), b: () => ({ due: due(b1) }) };
  const loop = startLoop();
  await clock.advance(5 * seconds);
  loop.wake();
  await clock.advance(1 * minutes);

  expect(ran).toEqual([
    ["a1", 0],
    ["b1", 0],
    ["a2", 10],
  ]);
});

test("sleeps until the smallest `next`, until a `wake`, or for 60 s", async () => {
  const looks: number[] = [];
  const start = clock.now();
  const [first, second] = [start.add({ seconds: 25 }), start.add({ seconds: 50 })];
  plans = {
    // One that has already passed is not waited for.
    w1: () => ({ due: [], next: first }),
    w2: (now) => {
      looks.push(start.until(now).total("seconds"));
      return { due: [], next: second };
    },
  };
  const loop = startLoop();
  await clock.advance(55 * seconds);
  loop.wake("w1");
  await clock.advance(65 * seconds);

  expect(looks).toEqual([0, 25, 50, 55, 115]);
  // It does not wait for the end of the sleep.
  await loop.stop();
});

test("an operation that ends without a new mark has failed, and with one has advanced", async () => {
  let reads = 0;
  const reread = async () => void (reads += 1);
  // The first read records nothing.
  plans = { w1: () => ({ due: [operation("read", reread, { mark: reads < 2 ? "a" : "b" })] }) };
  startLoop();
  await clock.advance(0);

  expect(secondsOf("read")).toEqual([0]);
  expect(failures(db)).toEqual([
    {
      object: "w1",
      operation: "read",
      times: 1,
      firstAt: "2026-12-24T10:00:00.000Z",
      nextAt: "2026-12-24T10:00:01.000Z",
      message: "Error: it ended, and the mark a is still due",
      exhausted: false,
    },
  ]);
  expect(logged).toEqual(["operation-failed w1 read Error: it ended, and the mark a is still due"]);

  plans["w1"] = () => ({ due: reads < 2 ? [operation("read", reread, { mark: "a" })] : [] });
  await clock.advance(1 * seconds);
  expect(secondsOf("read")).toEqual([0, 1]);
  expect(failures(db)).toEqual([]);
});

test("a defect is repeated after 1, 10, 60, 300 and 900 s, and then every 900 s, and only it", async () => {
  const told: [number, Failure][] = [];
  let tries = 0;
  let work = async (): Promise<void> => {
    throw new Error(`broken\n  ${++tries}`);
  };
  let others = 0;
  let isPublished = false;
  plans = {
    w1: () => ({
      due: [
        ...(isPublished ? [] : [operation("publish", () => work())]),
        ...(others < 3
          ? [operation("other", async () => void (others += 1), { mark: `${others}` })]
          : []),
      ],
    }),
  };
  startLoop({ exhausted: async (failure) => void told.push([clock.elapsed() / seconds, failure]) });
  await clock.advance(1270 * seconds);
  expect(secondsOf("other")).toEqual([0, 0, 0]);
  expect(secondsOf("publish")).toEqual([0, 1, 11, 71, 371]);
  expect(failures(db)).toMatchObject([{ times: 5, exhausted: false }]);
  expect(told).toEqual([]);

  await clock.advance(1000 * seconds);
  expect(secondsOf("publish")).toEqual([0, 1, 11, 71, 371, 1271, 2171]);
  const failure = {
    object: "w1",
    operation: "publish",
    times: 6,
    firstAt: "2026-12-24T10:00:00.000Z",
    nextAt: "2026-12-24T10:36:11.000Z",
    message: "Error: broken 6",
    exhausted: true,
  };
  const nextAt = "2026-12-24T10:51:11.000Z";
  const second = { ...failure, times: 7, nextAt, message: "Error: broken 7" };
  expect(told).toEqual([
    [1271, failure],
    [2171, second],
  ]);
  expect(failures(db)).toEqual([second]);

  work = async () => void (isPublished = true);
  await clock.advance(900 * seconds);
  expect(secondsOf("publish").at(-1)).toBe(3071);
  expect(failures(db)).toEqual([]);
});

test("the count crosses a cessation and a crash, and each start tries once what is exhausted", async () => {
  let isCeasing = false;
  plans = { E8: () => ({ due: isCeasing ? [] : [operation("invoke", broken)] }) };
  const loop = startLoop();
  await clock.advance(0);
  isCeasing = true;
  await clock.advance(300 * seconds);
  isCeasing = false;
  loop.wake("E8");
  await clock.advance(0);
  expect(secondsOf("invoke")).toEqual([0, 300]);

  // Of the 10 s until the third, 2 have passed.
  crash(2 * seconds);
  startLoop();
  await clock.advance(1300 * seconds);
  expect(secondsOf("invoke")).toEqual([8, 68, 368, 1268]);

  crash(2 * seconds);
  startLoop();
  await clock.advance(1000 * seconds);
  expect(secondsOf("invoke")).toEqual([0, 900]);
  expect(timesOf()).toEqual([["E8", "invoke", 8]]);
});

test("24 h of a running loop without being asked, while `plan` works, erase the count", async () => {
  let isAsked = true;
  let isAskedAgain = false;
  let isPlanBroken = false;
  let areObjectsBroken = false;
  const publish = operation("publish", broken);
  const objects = () => {
    if (areObjectsBroken) throw new Error("no objects");
    return Object.keys(plans);
  };
  const plan = () => ({ due: isAsked ? [publish] : [] });
  plans = {
    gone: plan,
    quiet: plan,
    again: () => (isAskedAgain ? { due: [publish] } : plan()),
    unknown() {
      if (isPlanBroken) throw new Error("no plan");
      return plan();
    },
  };
  const objectsKept = () => failures(db).map(({ object }) => object);
  startLoop({ objects });
  await clock.advance(0);
  isAsked = false;
  await clock.advance(20 * hours);

  // Each start counts from zero.
  crash(48 * hours);
  const loop = startLoop({ objects });
  isPlanBroken = true;
  delete plans["gone"];
  await clock.advance(10 * hours);
  isPlanBroken = false;
  isAskedAgain = true;
  loop.wake();
  await clock.advance(0);
  isAskedAgain = false;

  // The time with `objects` broken does not count.
  areObjectsBroken = true;
  await clock.advance(2 * hours);
  areObjectsBroken = false;
  await clock.advance(13.5 * hours);
  expect(objectsKept()).toEqual(["gone", "quiet", "again", "unknown"]);

  await clock.advance(1 * hours);
  expect(objectsKept()).toEqual(["again", "unknown"]);
});

test("what asks to wait is asked again later, sooner if a `wake` arrives while it runs", async () => {
  const ask = async () => {
    await clock.sleep(10 * seconds);
    return { waitSeconds: 60 };
  };
  plans = { w1: () => ({ due: [operation("ask", ask)] }) };
  const loop = startLoop();
  await clock.advance(5 * seconds);
  loop.wake("w2");
  await clock.advance(70 * seconds);
  expect(secondsOf("ask")).toEqual([0, 70]);

  loop.wake("w1");
  await clock.advance(100 * seconds);
  expect(secondsOf("ask")).toEqual([0, 70, 81, 151]);

  await clock.advance(50 * seconds);
  loop.wake();
  await clock.advance(10 * seconds);
  expect(secondsOf("ask")).toEqual([0, 70, 81, 151, 221, 232]);
  expect(failures(db)).toEqual([]);
});

test("`wake` ends the waits of its object, or all of them", async () => {
  const ask = async () => ({ waitSeconds: 600 });
  plans = {
    w1: () => ({ due: [operation("a", ask)] }),
    w2: () => ({ due: [operation("b", ask)] }),
  };
  const loop = startLoop();
  await clock.advance(100 * seconds);
  loop.wake("w1");
  await clock.advance(100 * seconds);
  loop.wake();
  await clock.advance(100 * seconds);

  expect(secondsOf("a")).toEqual([0, 100, 200]);
  expect(secondsOf("b")).toEqual([0, 200]);
});

test("with `stopsWhenExhausted`, waits for `renew` or for the start, whose try stays until it can run", async () => {
  let work: Operation["run"] = broken;
  const rest = { stopsWhenExhausted: true, series: urgent };
  const other = (name: string) => ({ name, mark: "1", run: broken, ...rest });
  plans = {
    E8: () => ({ due: [operation("advance", (signal) => work(signal), rest), other("other")] }),
    E9: () => ({ due: [other("advance")] }),
  };
  const loop = startLoop();
  await clock.advance(3 * hours);
  expect(secondsOf("advance")).toEqual([0, 1, 11, 71, 131, 191]);

  ran = [];
  db.transaction((tx) => renew(tx, clock.now(), "E8", "advance"));
  expect(timesOf()).toEqual([
    ["E8", "advance", 0],
    ["E9", "advance", 6],
    ["E8", "other", 6],
  ]);
  loop.wake("E8");
  await clock.advance(3 * hours);
  const again = [0, 1, 11, 71, 131, 191].map((second) => 3 * 3600 + second);
  expect(secondsOf("advance")).toEqual(again);
  expect(failures(db)[0]).toMatchObject({ times: 6, firstAt: "2026-12-24T10:00:00.000Z" });

  crash(0);
  work = async () => ({ waitSeconds: 60 });
  startLoop();
  await clock.advance(150 * seconds);
  const [mine, ...others] = timesOf();
  expect(mine).toEqual(["E8", "advance", 6]);
  expect(others).toEqual([
    ["E9", "advance", 7],
    ["E8", "other", 7],
  ]);
  work = broken;
  await clock.advance(1 * hours);
  expect(secondsOf("advance")).toEqual([0, 60, 120, 180]);
  expect(timesOf()).toEqual([["E8", "advance", 7], ...others]);
});

test("a `plan` that throws holds only its object, and `wake` does not hurry it", async () => {
  let isPlanBroken = false;
  let isPublished = false;
  const asked: number[] = [];
  const publish = async () => {
    if (clock.elapsed() === 0) throw new Error("broken");
    await clock.sleep(5 * seconds);
    isPublished = true;
  };
  plans = {
    w1() {
      asked.push(clock.elapsed() / seconds);
      if (isPlanBroken) throw new Error("no plan");
      return { due: isPublished ? [] : [operation("publish", publish)] };
    },
    w2: () => ({ due: [operation("ask", async () => ({ waitSeconds: 30 }))] }),
  };
  const loop = startLoop();
  await clock.advance(2 * seconds);
  isPlanBroken = true;
  await clock.advance(18 * seconds);
  expect(timesOf()).toEqual([
    ["w1", "publish", 1],
    ["w1", "plan", 3],
  ]);

  // The operation ended while the plan was broken: only now it is known that it advanced.
  isPlanBroken = false;
  loop.wake();
  await clock.advance(58 * seconds);
  expect(asked).toEqual([0, 0, 1, 6, 7, 17, 77]);
  expect(secondsOf("ask")).toEqual([0, 20, 50]);
  expect(failures(db)).toEqual([]);
});

test("an operation that throws while the plan is broken is recorded at once", async () => {
  let isPlanBroken = false;
  const publish = async () => {
    isPlanBroken = true;
    throw new Error("broken");
  };
  plans = {
    w1() {
      if (isPlanBroken) throw new Error("no plan");
      return { due: [operation("publish", publish)] };
    },
  };
  startLoop();
  await clock.advance(0);

  expect(timesOf()).toEqual([
    ["w1", "plan", 1],
    ["w1", "publish", 1],
  ]);
});

test("an `objects` that throws holds the module, and is told as the plan of `module`", async () => {
  const told: string[] = [];
  let isBroken = true;
  plans = { w1: () => ({ due: [operation("ask", async () => ({ waitSeconds: 9000 }))] }) };
  startLoop({
    objects() {
      if (isBroken) throw new Error("no objects");
      return ["w1"];
    },
    async exhausted({ object, operation: name }) {
      told.push(`${object} ${name}`);
      if (told.length === 1) throw new Error("not now");
    },
  });
  await clock.advance(1300 * seconds);
  expect(ran).toEqual([]);
  expect(timesOf()).toEqual([["module", "plan", 6]]);
  expect(notices()).toEqual([]);
  expect(told).toEqual(["module plan", "module plan"]);

  isBroken = false;
  await clock.advance(900 * seconds);
  expect(secondsOf("ask")).toEqual([2171]);
  expect(failures(db)).toEqual([]);
});

test("an `exhausted` that throws is repeated by the series, until it is accepted", async () => {
  const told: [string, number][] = [];
  let refusals = 2;
  let work = broken;
  let isPublished = false;
  const exhausted = async (failure: Failure) => {
    told.push([failure.operation, clock.elapsed() / seconds]);
    if (refusals-- > 0) throw new Error("not now");
  };
  const publish = operation("publish", () => work());
  plans = {
    w1() {
      // The module knows about the failure before the object does anything else.
      const isUntold = clock.elapsed() === 1271 * seconds && told.length === 0;
      return {
        due: [...(isPublished ? [] : [publish]), ...(isUntold ? [operation("early")] : [])],
      };
    },
  };
  startLoop({ exhausted });
  await clock.advance(1375 * seconds);
  expect(told.map(([, at]) => at)).toEqual([1271, 1272, 1282]);
  expect(secondsOf("early")).toEqual([]);
  expect(timesOf()).toEqual([["w1", "publish", 6]]);

  // It never becomes the subject of another notice, nor appears, and each start tries it at once.
  refusals = Number.POSITIVE_INFINITY;
  await clock.advance(1 * hours);
  expect(new Set(told.map(([name]) => name))).toEqual(new Set(["publish"]));
  expect(timesOf()).toEqual([["w1", "publish", 10]]);
  crash(0);
  told.length = 0;
  startLoop({ exhausted });
  await clock.advance(0);
  expect(told).toEqual([["publish", 0]]);
  work = async () => void (isPublished = true);
  await clock.advance(900 * seconds);
  expect(failures(db)).toEqual([]);
  expect(notices()).toEqual([]);
});

test("an `exhausted` slower than the interval does not hide the next failure", async () => {
  const told: number[] = [];
  plans = {
    w1() {
      throw new Error("no plan");
    },
  };
  startLoop({
    async exhausted({ times }) {
      told.push(times);
      if (times === 6) await clock.sleep(1000 * seconds);
    },
  });
  await clock.advance(2300 * seconds);

  expect(told).toEqual([6, 7]);
});

test("`forget` erases the failures of the object, and only them", async () => {
  plans = {
    E8: () => ({ due: [operation("publish", broken)] }),
    "E8/cessation": () => ({ due: [operation("cease", broken)] }),
  };
  const loop = startLoop();
  await clock.advance(20 * seconds);
  db.transaction((tx) => forget(tx, "E8"));
  loop.wake();
  await clock.advance(0);

  expect(secondsOf("publish")).toEqual([0, 1, 11, 20]);
  expect(timesOf()).toEqual([
    ["E8/cessation", "cease", 3],
    ["E8", "publish", 1],
  ]);
});

test("when the clock goes back, the next try is at most one interval away", async () => {
  plans = { w1: () => ({ due: [operation("publish", broken)] }) };
  const loop = startLoop();
  await clock.advance(20 * seconds);
  clock.set("2026-12-24T09:55:00.000Z");
  await clock.advance(60 * seconds);
  // Noticed at the look of the second 71, when it was 09:55:51, and 320 s were missing. The interval is 60 s.
  expect(failures(db)).toMatchObject([{ times: 3, nextAt: "2026-12-24T09:56:51.000Z" }]);
  await clock.advance(60 * seconds);
  expect(secondsOf("publish")).toEqual([0, 1, 11, 131]);

  db.transaction((tx) => renew(tx, clock.now(), "w1", "publish"));
  clock.set("2026-12-24T08:00:00.000Z");
  loop.wake();
  await clock.advance(0);
  expect(secondsOf("publish").at(-1)).toBe(140);
});

test("a series that ends is not repeated any more, except once at each start", async () => {
  const run = () => {
    ran.push(["publish", clock.elapsed() / seconds]);
    throw new Error("before any promise");
  };
  const series = { steps: [10, 10, 10, 10, 10], afterwards: null };
  plans = { w1: () => ({ due: [{ name: "publish", mark: "1", series, run }] }) };
  startLoop();
  await clock.advance(1 * hours);

  expect(secondsOf("publish")).toEqual([0, 10, 20, 30, 40, 50]);

  crash(0);
  startLoop();
  await clock.advance(1 * hours);
  expect(secondsOf("publish")).toEqual([0]);
  expect(timesOf()).toEqual([["w1", "publish", 7]]);
});

test("`stop` starts nothing else, warns by the signal and waits for the end", async () => {
  let isPublished = false;
  let isStopped = false;
  const publish = async (signal: AbortSignal) => {
    if (clock.elapsed() === 0) throw new Error("broken");
    await clock.sleep(1 * hours, signal);
    await clock.sleep(5 * seconds);
    isPublished = true;
  };
  plans = {
    w1: () => ({ due: [operation(isPublished ? "next" : "publish", publish)] }),
    w2: (now) => ({ due: [], next: now.add({ seconds: 1 }) }),
  };
  const loop = startLoop();
  await clock.advance(10 * seconds);
  const stopped = loop.stop().then(() => (isStopped = true));
  await clock.advance(4 * seconds);
  expect(isStopped).toBe(false);
  await clock.advance(1 * seconds);
  expect(isStopped).toBe(true);
  await stopped;

  loop.wake();
  await clock.advance(1 * hours);
  expect(ran).toEqual([
    ["publish", 0],
    ["publish", 1],
  ]);
  // It advanced, although the loop was already stopping.
  expect(failures(db)).toEqual([]);
});

test.each([
  ["ends", async () => {}, []],
  ["throws", broken, ["operation-failed w1 watch Error: broken"]],
])(
  "what %s after `stop` is not a failure, and the next start runs it at once",
  async (_name, end, lines) => {
    const watch = operation("watch", async (signal) => {
      await clock.sleep(1 * hours, signal);
      await end();
    });
    plans = { w1: () => ({ due: [watch] }) };
    for (let start = 0; start < 6; start += 1) {
      crash(0);
      logged = [];
      const loop = startLoop();
      await clock.advance(5 * seconds);
      await loop.stop();
      expect(secondsOf("watch")).toEqual([0]);
      expect(logged).toEqual(lines);
      expect(failures(db)).toEqual([]);
    }
  },
);

test("waking the loop from inside a region does not take the region to the operation", async () => {
  const region = createRegion(1);
  let isDue = false;
  const enter = () => region(async () => void (isDue = false));
  plans = { w1: () => ({ due: isDue ? [operation("enter", enter)] : [] }) };
  const loop = startLoop();
  await clock.advance(1 * seconds);
  await region(async () => {
    isDue = true;
    loop.wake("w1");
  });
  await clock.advance(0);

  expect(secondsOf("enter")).toEqual([1]);
  expect(isDue).toBe(false);
  expect(logged).toEqual([]);
});

test("a failure that the database refuses is recorded later, without repeating the operation before", async () => {
  let isRefusing = true;
  const transaction: Database["transaction"] = (work) => {
    if (isRefusing) throw new Error("refused");
    return db.transaction(work);
  };
  // The look before the refusal asked for a sleep of 1 s.
  const next = clock.now().add({ seconds: 1 });
  plans = { w1: () => ({ due: [operation("publish", broken)], next }) };
  startLoop({ database: { ...db, transaction } });
  await clock.advance(30 * seconds);
  expect(logged).toEqual([
    "operation-failed w1 publish Error: broken",
    "work-loop-failed   Error: refused",
  ]);

  isRefusing = false;
  await clock.advance(31 * seconds);
  expect(secondsOf("publish")).toEqual([0, 61]);
  expect(timesOf()).toEqual([["w1", "publish", 2]]);
});
