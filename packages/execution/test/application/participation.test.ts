import { describe, expect, test } from "vitest";
import type { Level } from "../../src/api/types.ts";
import { mustCease } from "../../src/domain/recording.ts";
import type { Run } from "../../src/domain/run.ts";
import type { Move } from "../doubles/agent-script.ts";
import { invocation, sandbox, working } from "../invocation.ts";
import { requestOf } from "../request.ts";
import { started } from "../started.ts";
import { factory, flush, start } from "./ceasing.ts";

const reads: Move = { calls: [{ tool: "readTracker", input: { reference: "7" } }] };
const bash: Move = { calls: [{ tool: "bash", input: { command: "npm test" } }] };
const owner = { type: "work", unit: "u1" } as const;

type Place = ReturnType<typeof factory>;
type Controller = ReturnType<Place["controller"]>;
type Order = (controller: Controller, place: Place) => Promise<unknown>;

const setLevel =
  (level: Level, version = 1): Order =>
  ({ runControl }) =>
    runControl.setLevel({ run: "r1", version, level });
const installation =
  (isStopping: boolean): Order =>
  ({ installationChanges }, { operatingCondition }) => {
    operatingCondition.isStopping = isStopping;
    return installationChanges.changed();
  };
/** What Resources says of the sandbox. */
const becomes =
  (kind: "alive" | "verifying" | "ceased"): Order =>
  ({ resourceChanges }, { situation }) => {
    situation.situations.set("sb1", { kind });
    return resourceChanges.changed({ owner });
  };

/** The agent waits for a tool of the Factory, and does not hear that it has to stop. The loop does nothing. */
async function deaf() {
  const place = factory([reads, bash]);
  const controller = place.controller();
  await controller.begin();
  place.machine.processes.get("i1")!.isDeaf = true;
  return { place, controller };
}

/** Each order, and the end that it asks for. */
const orders = [
  ["interrupted", setLevel("interrupted"), "level"],
  ["ended", setLevel("ended"), "level"],
  ["the Installation stops", installation(true), "installation"],
  ["the sandbox does not answer", becomes("verifying"), "sandbox-silent"],
  ["the sandbox ceased", becomes("ceased"), "sandbox-lost"],
] as const;

test.each(orders)(
  "%s, in the middle of a command: the agent hears it with the answer, and not when the loop looks",
  async (_name, order, cause) => {
    const place = factory([bash]);
    const controller = place.controller();
    const { first } = await controller.begin();
    await place.clock.advance(10_000);
    expect(place.commands()).toEqual(["npm test"]);
    await order(controller, place);
    await first;
    await flush();
    expect(place.machine.processes.get("i1")!.isAlive).toBe(false);

    expect((await controller.work())!.again).toBeUndefined();
    expect(place.invocation()).toMatchObject({
      end: { cause },
      endedAt: expect.any(String),
      commands: "stopped",
    });
    expect(place.occurrence()).toMatchObject({
      isAttemptOpen: cause !== "sandbox-lost",
      spent: { seconds: 10 },
      delivery: null,
    });
    expect(place.commands()).toEqual(["npm test"]);
  },
);

test.each(orders)(
  "%s: from the answer on, the agent does nothing more, even if it lives",
  async (_name, order, cause) => {
    const { place, controller } = await deaf();
    await order(controller, place);
    expect(place.invocation().end).toEqual({ at: start, cause });
    place.tool.resolve();
    await flush();
    expect(place.machine.processes.get("i1")!.isAlive).toBe(true);
    expect(place.commands()).toEqual([]);
  },
);

test.each([
  ["suspended", setLevel("suspended")],
  ["free", setLevel("free")],
  ["the Configuration changed", installation(false)],
  ["the sandbox answers", becomes("alive")],
] as const)("%s: the agent goes on", async (_name, order) => {
  const { place, controller } = await deaf();
  await order(controller, place);
  place.tool.resolve();
  await flush();
  expect(place.invocation().end).toBeNull();
  expect(place.commands()).toEqual(["npm test"]);
});

test("what the Installation withholds is recorded act by act, and nobody ends while `cease` is withheld", async () => {
  const { place, controller } = await deaf();
  const withhold = async (...withheld: string[]) => {
    place.operatingCondition.check = async ({ act }) => ({
      kind: withheld.includes(act) ? "withheld" : "allowed",
    });
    await controller.installationChanges.changed();
    return { ...place.kept.restriction, hasToEnd: place.invocation().end !== null };
  };
  expect(await withhold("start")).toEqual({ start: true, finish: false, hasToEnd: false });
  expect(await withhold("finish", "cease")).toEqual({
    start: false,
    finish: true,
    hasToEnd: false,
  });
  expect(await withhold("start", "finish")).toEqual({ start: true, finish: true, hasToEnd: true });
  expect(await withhold()).toEqual({ start: false, finish: false, hasToEnd: true });
});

test("the Installation and the level: to lift one does not lift the other", async () => {
  const { place, controller } = await deaf();
  const { kept } = place;
  const isHeld = () => mustCease(place.run(), kept.restriction);
  await Promise.all([
    installation(true)(controller, place),
    setLevel("interrupted")(controller, place),
  ]);
  expect(place.run().level.level).toBe("interrupted");
  expect(kept.restriction).toEqual({ start: true, finish: true });

  // The Installation answered before it began to stop, and the level arrives after that.
  place.operatingCondition.isStopping = false;
  await setLevel("free", 2)(controller, place);
  expect(isHeld()).toBe(true);
  await setLevel("interrupted", 3)(controller, place);
  await installation(false)(controller, place);
  expect(kept.restriction).toEqual({ start: false, finish: false });
  expect(isHeld()).toBe(true);
  await setLevel("free", 4)(controller, place);
  expect(isHeld()).toBe(false);
});

test("an order in the middle of an end that another cause asked for does not change the cause", async () => {
  const { place, controller } = await deaf();
  controller.require("occurrence-cost");
  const ending = controller.work();
  await place.clock.advance(5000);
  await setLevel("interrupted")(controller, place);
  await installation(true)(controller, place);
  await becomes("ceased")(controller, place);
  expect(place.invocation()).toMatchObject({
    end: { at: start, cause: "occurrence-cost" },
    endedAt: null,
  });
  place.tool.resolve();
  await ending;
  await controller.work();
  expect(place.invocation()).toMatchObject({
    end: { at: start, cause: "occurrence-cost" },
    endedAt: expect.any(String),
  });
  const codes = place.run().stops.flatMap(({ causes }) => causes.map(({ code }) => code));
  expect(codes).toContain("cost-exhausted");
});

/** `r1` to `r3`, each one with an agent of its own. */
function three() {
  const place = factory([]);
  for (const number of [1, 2, 3]) {
    const run = `r${number}`;
    const request = requestOf(run, `u${number}`);
    place.kept.runs.set(run, working({ ...started, request }, { id: `i${number}` }));
  }
  const ends = () => [...place.kept.runs.values()].map(({ invocations }) => invocations[0]!.end);
  return { ...place, ends };
}

test("a fall in the middle of a stop: again, it asks the ones that are missing, and the others keep their instant", async () => {
  const total = 4;
  for (let last = 0; last <= total; last++) {
    const { controller, operatingCondition, clock, kept, ends } = three();
    operatingCondition.isStopping = true;
    const writes = { done: 0, last };
    await controller(writes)
      .installationChanges.changed()
      .catch(() => undefined);
    expect(writes.done).toBe(last);
    // The first thing of all: nothing begins any more.
    expect(kept.restriction.start).toBe(last > 0);

    await clock.advance(60_000);
    expect(await controller().installationChanges.changed()).toEqual({ kind: "noted" });
    const later = "2026-12-30T10:01:00.000Z";
    expect(ends()).toEqual(
      [2, 3, 4].map((write) => ({ at: write <= last ? start : later, cause: "installation" })),
    );
  }
});

test("a damaged record keeps no other agent from stopping, and no notice from its answer", async () => {
  const { controller, operatingCondition, situation, kept, ends } = three();
  kept.damaged.add("r2");
  operatingCondition.isStopping = true;
  const { installationChanges, resourceChanges } = controller();
  await installationChanges.changed();
  expect(ends().map((end) => end?.cause)).toEqual(["installation", undefined, "installation"]);
  situation.situations.clear();
  const ofDamaged = await resourceChanges.changed({ owner: { type: "work", unit: "u2" } });
  expect(ofDamaged).toEqual({ kind: "noted" });
});

describe("a notice of Resources", () => {
  const owned = (change: Partial<Run>) => {
    const place = factory([]);
    place.kept.runs.set("r1", { ...place.run(), ...change });
    return place;
  };
  test("before the sandbox is ready, there is nothing to read", async () => {
    const waiting = { sandbox: sandbox({ resource: null }), invocations: [] };
    const place = owned(waiting);
    place.situation.situations.clear();
    await place.controller().resourceChanges.changed({ owner });
    expect(place.run()).toMatchObject(waiting);
  });
  test("an answer that comes after the run changed its sandbox ends no agent of the new one", async () => {
    const place = owned({});
    const { resourceChanges } = place.controller();
    const changed = working(place.run(), { id: "i2", sandbox: "sb2" });
    place.situation.read = async () => {
      place.kept.runs.set("r1", { ...changed, sandbox: sandbox({ resource: "sb2" }) });
      return { kind: "ceased" };
    };
    await resourceChanges.changed({ owner });
    expect(place.run().sandbox).toEqual(sandbox({ resource: "sb2" }));
    expect(place.invocation()).toMatchObject({ id: "i2", end: null });
  });
  test("without an agent at work, the attempt fails at once, and an end from before stays", async () => {
    const ended = { goneAt: start, endedAt: start, commands: "stopped" } as const;
    const place = owned({
      invocations: [invocation({ ...ended, end: { at: start, cause: "level" } })],
    });
    await becomes("verifying")(place.controller(), place);
    expect(place.run().sandbox).toEqual(sandbox({ isSilent: true }));
    expect(place.occurrence().isAttemptOpen).toBe(true);
    await becomes("ceased")(place.controller(), place);
    expect(place.run().sandbox).toEqual(sandbox({ isLost: true }));
    expect(place.occurrence().isAttemptOpen).toBe(false);
    expect(place.invocation().end!.cause).toBe("level");
  });
});

describe("a stop waits", () => {
  const processRuns = {
    subject: "Invocação i1",
    cause: "O processo do agente ainda não terminou.",
    action: "A Factory continua conferindo. Se demorar, encerre o processo na máquina.",
  };
  const damaged = {
    subject: "Execução do processo r2",
    cause: "O registro da Execução do processo r2 não pode ser lido.",
    action: "Siga «Registro estragado», no guia de instalação.",
  };

  test("for the process, then for the tool, and not for the session", async () => {
    const { place, controller } = await deaf();
    const { safeStop, work, executionFailures } = controller;
    await installation(true)(controller, place);
    expect(await safeStop.check()).toEqual({ kind: "pending", items: [processRuns] });

    expect((await work())!.again).toBe(60);
    expect(await safeStop.check()).toEqual({
      kind: "pending",
      items: [
        {
          subject: "Invocação i1",
          cause: "Uma ferramenta da Factory ainda não respondeu.",
          action: "A Factory continua conferindo.",
        },
      ],
    });

    await place.clock.advance(600_000);
    // Of another run, whose record says nothing any more.
    place.kept.runs.set("r2", working({ ...started, request: requestOf("r2", "u2") }));
    place.kept.damaged.add("r2");
    expect(await executionFailures.list()).toMatchObject({
      unconfirmed: [
        {
          invocation: "i1",
          unit: "u1",
          since: start,
          text: "Uma ferramenta da Factory não respondeu no prazo. Reinicie o Controlador.",
        },
      ],
      unreadable: [{ run: "r2", unit: "u2" }],
    });
    place.kept.runs.delete("r2");

    place.tool.resolve();
    await flush();
    // As with a full disk, its session cannot be kept.
    place.files.texts.clear();
    await expect(work()).rejects.toThrow("does not exist");
    expect(place.invocation().endedAt).toBeNull();
    expect(await safeStop.check()).toEqual({ kind: "confirmed" });
  });

  test("not for a tool of a Controller that fell", async () => {
    const { place } = await deaf();
    place.kept.runs.set("r1", working(place.run(), { goneAt: start }));
    expect(await place.controller().safeStop.check()).toEqual({ kind: "confirmed" });
  });

  test("for a damaged record, only if one of its agents did not end", async () => {
    const { kept, controller } = three();
    const { safeStop } = controller();
    const end = { goneAt: start, endedAt: start };
    kept.runs.delete("r3");
    kept.damaged.add("r2");
    expect(await safeStop.check()).toEqual({ kind: "pending", items: [processRuns, damaged] });
    kept.runs.set("r1", working(started, end));
    const reason = `${damaged.cause} ${damaged.action}`;
    expect(await safeStop.check()).toEqual({ kind: "inconclusive", reason });
    kept.damaged.add("r1");
    kept.runs.set("r1", working(started));
    expect(await safeStop.check()).toEqual({
      kind: "inconclusive",
      reason: `O registro da Execução do processo r1 não pode ser lido. ${reason}`,
    });
    kept.damaged.delete("r1");
    kept.runs.set("r1", working(started, end));
    kept.runs.set("r2", working(started, end));
    expect(await safeStop.check()).toEqual({ kind: "confirmed" });
  });
});
