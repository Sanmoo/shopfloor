import { describe, expect, test } from "vitest";
import { sampleOutcomes } from "../../api-test/publish-activity.ts";
import type { Risk } from "../../src/api/types.ts";
import { nextOfEnvironment } from "../../src/domain/leaving.ts";
import type { Judgement, Occurrence, Publication, Run, Sandbox } from "../../src/domain/run.ts";
import { stopForDefect } from "../../src/domain/stops.ts";
import { invocation, occurrence, publication, resultWith, sandbox } from "../invocation.ts";
import { started } from "../started.ts";
import { stopFor } from "../stops.ts";

const at = "2026-12-30T10:00:00.000Z";
const moment = { now: at, newId: () => "p1" };
const turns = [{ from: at, to: at, markedAt: at }];
const over = invocation({
  turns,
  end: { at, cause: "level" },
  goneAt: at,
  endedAt: at,
  commands: "stopped",
});
/** The last agent is over, and what it did is safe. */
const run: Run = {
  ...started,
  allocation: "a1",
  sandbox: sandbox({ savedTurns: 1 }),
  occurrences: [occurrence()],
  invocations: [over],
};
const activity = (change: Partial<Occurrence>): Partial<Run> => ({
  occurrences: [occurrence(change)],
});
const inSandbox = (change: Partial<Sandbox>): Partial<Run> => ({
  sandbox: sandbox({ savedTurns: 1, ...change }),
});
const delivery = (judgement: Judgement | null) => ({ number: 1, output: {}, judgement });
const approved = { kind: "approved", version: null, change: null } as const;
/** The result was accepted, and it is published. */
const publishing = (change: Partial<Publication>, own: Partial<Occurrence> = {}): Partial<Run> => ({
  occurrences: [
    occurrence({ result: resultWith(true) }),
    occurrence({
      position: "2",
      step: "publish",
      limits: { attempts: 3, minutes: null, costMicroUsd: null },
      publication: publication(change),
      ...own,
    }),
  ],
});
const answered = (kind: keyof typeof sampleOutcomes, phase: Publication["phase"]) =>
  publishing({ answer: { ...sampleOutcomes[kind], number: 1 }, phase });
const waiting = { kind: "quota", since: at, agent: "builder", queue: "q1", models: [] } as const;
const risk: Risk = {
  episode: "e1",
  cause: { code: "sandbox-silent", text: "o ambiente não responde" },
  safePoint: null,
  atRisk: [],
  dataMissing: true,
};

const free = { start: false, finish: false };
const stopping = { start: true, finish: true };
const next = (change: Partial<Run>, restriction = free, isTrying = false) =>
  nextOfEnvironment({ ...run, ...change }, restriction, () => isTrying);
const atLevel = (level: Run["level"]["level"], change: Partial<Run> = {}) => ({
  ...change,
  level: { version: 1, level },
});
const stopped = (codes: Parameters<typeof stopFor>[1], change: Partial<Run> = {}) =>
  stopFor({ ...run, ...change }, codes, moment);
type Row = [string, Partial<Run>];

describe("something may begin next: it stays", () => {
  test.each<Row>([
    ["an agent takes the activity forward", {}],
    [
      "what was delivered came back",
      activity({ delivery: delivery({ kind: "returned", text: "x" }) }),
    ],
    ["what was delivered is to be judged", activity({ delivery: delivery(null) })],
    ["what was delivered is to be accepted", activity({ delivery: delivery(approved) })],
    ["to publish is due", publishing({})],
    [
      "the publication was asked for, and nobody knows whether it arrived",
      publishing({ phase: "asked" }),
    ],
    ["who publishes is at it", answered("under-way", "applied")],
    ["an answer about the publication did not count yet", answered("no-effect", "answered")],
    ["the sandbox does not answer", inSandbox({ isSilent: true, savedTurns: 0 })],
  ])("%s", (_name, change) => {
    expect(next(change)).toBeNull();
  });
});

describe("nothing begins next: it is left, and only the slot goes when there is no sandbox", () => {
  const rows: Row[] = [
    ["it waits for quota", activity({ waiting })],
    ["it stopped", stopped(["time-exhausted"])],
    ["the whole run stopped", stopped(["reserve-exhausted"])],
    [
      "it stopped for a defect",
      stopped(["internal-failure"], activity({ delivery: delivery(approved) })),
    ],
    [
      "nobody knows whether it was published",
      publishing({ phase: "applied" }, { waiting: { kind: "publication", since: at } }),
    ],
    [
      "the process got to its end",
      {
        ...activity({ result: resultWith(true) }),
        end: { position: "3", outcome: "complete", show: [] },
      },
    ],
    ["it is suspended", atLevel("suspended")],
    [
      "it is interrupted, with a delivery that nobody judged",
      atLevel("interrupted", activity({ delivery: delivery(null) })),
    ],
    ["the requester ended it", atLevel("ended")],
    ["it is suspended before it publishes", atLevel("suspended", publishing({}))],
    [
      "the requester ended it, and the last answer is about another request",
      atLevel(
        "ended",
        publishing({ phase: "asked", answer: { ...sampleOutcomes["under-way"], number: 1 } }),
      ),
    ],
  ];
  test.each(rows)("%s", (_name, change) => {
    expect(next(change)).toBe("leave");
    expect(next({ ...change, sandbox: null })).toBe("leave");
    expect(next({ ...change, sandbox: sandbox({ resource: null }) })).toBe("leave");
    expect(next({ ...change, sandbox: null, allocation: null })).toBeNull();
  });

  test.each<Row>([
    ["an agent takes the activity forward", {}],
    ["what was delivered is to be judged", activity({ delivery: delivery(null) })],
    ["who publishes is at it, and sends nothing now", answered("under-way", "applied")],
  ])("the Installation stops: %s", (_name, change) => {
    expect(next(change, stopping)).toBe("leave");
  });
});

describe("who publishes is at it: only its next answer lets go of the environment, whatever the team asks", () => {
  test.each(["suspended", "interrupted", "ended"] as const)("%s", (level) => {
    for (const phase of ["answered", "applied"] as const)
      expect(next(atLevel(level, answered("under-way", phase)))).toBeNull();
    expect(next(atLevel(level, answered("done", "answered")))).toBe("leave");
  });
});

describe("the sandbox does not serve any more", () => {
  test.each<Row>([
    ["it is gone", inSandbox({ isLost: true })],
    ["it refused the work, or what was in it was refused", inSandbox({ hasRefused: true })],
    ["the team gave up what is in it", inSandbox({ isDiscarded: true })],
    [
      "a command never proved that it stopped",
      { invocations: [{ ...over, commands: "abandoned" }] },
    ],
  ])("%s", (_name, change) => {
    expect(next(change)).toBe("leave");
    expect(next({ ...change, ...answered("under-way", "applied") })).toBe("leave");
  });
});

describe("it waits for what comes first", () => {
  test.each<Row>([
    ["an agent did not end", { invocations: [{ ...over, endedAt: null }] }],
    ["a command of it may still run there", { invocations: [{ ...over, commands: "unproven" }] }],
  ])("%s, also when it is interrupted, or the sandbox is gone", (_name, change) => {
    expect(next(atLevel("interrupted", change))).toBeNull();
    expect(next({ ...change, ...inSandbox({ isLost: true }) })).toBeNull();
  });

  test("a delivery may be judged: suspended, and also with a command that nobody proves to be over", () => {
    const unjudged = activity({ delivery: delivery(null) });
    expect(next(atLevel("suspended", unjudged))).toBeNull();
    expect(next({ ...unjudged, invocations: [{ ...over, commands: "abandoned" }] })).toBeNull();
  });
});

describe("the work at risk: the sandbox stays, and only the team says what becomes of it", () => {
  const atRisk = stopped(
    ["not-preserved"],
    activity({ delivery: delivery({ kind: "not-preserved" }) }),
  );
  test("whatever the level, and while the Installation stops", () => {
    expect(next(atRisk)).toBeNull();
    expect(next({ ...atRisk, ...atLevel("interrupted") })).toBeNull();
    expect(next(atRisk, stopping)).toBeNull();
  });

  test("it is being left: not even when the run may go on again. The end of the run does not wait", () => {
    const refused = { ...atRisk, ...inSandbox({ preservation: { isFinal: true, answer: risk } }) };
    expect(next(refused)).toBeNull();
    expect(next({ ...refused, ...atLevel("ended") })).toBe("leave");
    expect(next({ ...atRisk, ...atLevel("ended") })).toBe("leave");
  });

  test("the team asks again: whoever asked before asks", () => {
    expect(
      next({ ...atRisk, ...inSandbox({ preservation: { isFinal: true, answer: null } }) }),
    ).toBe("leave");
    const again = {
      ...atRisk,
      ...activity({}),
      ...inSandbox({ preservation: { isFinal: false, answer: null } }),
    };
    expect(next(again)).toBe("preserve");
    expect(next({ ...again, ...atLevel("interrupted") })).toBe("preserve");
  });
});

test("what was begun goes on to its end, also when the run may go on again", () => {
  for (const answer of ["safe", null] as const)
    expect(next(inSandbox({ preservation: { isFinal: true, answer } }))).toBe("leave");
});

describe("the sandbox goes on, and what the last agent did is only there", () => {
  test("it is saved before anything else begins", () => {
    expect(next(inSandbox({ savedTurns: 0 }))).toBe("preserve");
  });
  test("only what is of this sandbox counts", () => {
    const elsewhere = { ...over, sandbox: "sb0", commands: "abandoned" } as const;
    expect(next({ ...inSandbox({ savedTurns: 0 }), invocations: [elsewhere] })).toBeNull();
  });
  test("if it is going to be left, it is saved then", () => {
    expect(next({ ...inSandbox({ savedTurns: 0 }), ...atLevel("interrupted") })).toBe("leave");
  });
});

describe("it stopped for a defect, and the start of the Controller tries once more", () => {
  test("the environment is of that try until its end", () => {
    const failed = { operation: "run-activity", times: 6 } as const;
    const defect = stopForDefect(run, "0", failed, moment);
    expect(next(defect)).toBe("leave");
    expect(next(defect, free, true)).toBeNull();
    expect(next(stopped(["time-exhausted"], { stops: defect.stops }), free, true)).toBe("leave");
  });
});
