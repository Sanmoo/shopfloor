import { describe, expect, test } from "vitest";
import type { Move } from "../doubles/agent-script.ts";
import { sandbox } from "../invocation.ts";
import { factory, flush } from "./ceasing.ts";
import { preparing } from "./preparing.ts";

const bash: Move = { calls: [{ tool: "bash", input: { command: "npm test" } }] };

/** An agent at work for 10 s, and, over the same record, what prepares the next one. */
async function working(script: readonly Move[]) {
  const place = factory(script);
  const controller = place.controller();
  const attended = await controller.begin();
  await place.clock.advance(10_000);
  const next = preparing({ ...place.run(), allocation: "a1" }, place.kept);
  await next.startUnit();
  const { look, leave } = next.controller();
  /** What the agent did is saved, as the loop has it done before another one begins. */
  const save = async () => {
    await leave.plan("run/r1").due[0]!.run(new AbortController().signal);
  };
  return { ...place, ...controller, ...attended, next, look, save };
}

test("interrupted in the middle of a command, and free again: the same attempt goes on in the same sandbox", async () => {
  const { runControl, first, work, look, save, run, occurrence } = await working([bash]);
  await runControl.setLevel({ run: "r1", version: 1, level: "interrupted" });
  // Before its end is recorded, nothing takes the place of the agent.
  expect(await look()).toBeNull();
  await first;
  await work();
  expect(occurrence()).toMatchObject({ code: null });
  await runControl.setLevel({ run: "r1", version: 2, level: "free" });
  expect(await look()).toBeNull();
  await save();
  expect(await look()).toBe(60);
  expect(run()).toMatchObject({ sandbox: sandbox({ savedTurns: 1 }), stops: [] });
  expect(occurrence()).toMatchObject({
    attempt: 2,
    isAttemptOpen: true,
    delay: null,
    inputs: { sandbox: "sb1" },
    spent: { seconds: 10 },
  });
});

describe("the sandbox stops answering in the middle of a command", () => {
  async function silent() {
    const place = await working([bash]);
    for (const { operation, situation } of [place, place.next]) {
      operation.disconnect("sb1");
      situation.situations.set("sb1", { kind: "verifying" });
    }
    await flush();
    expect(place.invocation().end).toMatchObject({ cause: "sandbox-silent" });
    expect((await place.work())!.again).toBe(30);
    expect(await place.look()).toBe(60);
    expect(place.occurrence()).toMatchObject({
      attempt: 2,
      isAttemptOpen: true,
      code: null,
      delay: { reason: { code: "sandbox-silent" } },
    });
    return place;
  }

  test("and answers again: the same attempt goes on once the command is proved to have stopped", async () => {
    const place = await silent();
    const { operation, situation, next, work, look, run, occurrence, commands } = place;
    for (const each of [situation, next.situation]) each.situations.set("sb1", { kind: "alive" });
    next.operation.reconnect("sb1");
    expect(await look()).toBe(60);
    expect(occurrence()).toMatchObject({
      code: null,
      delay: { reason: { code: "earlier-commands-ending" } },
    });
    operation.reconnect("sb1");
    expect((await work())!.again).toBeUndefined();
    await place.save();
    expect(await look()).toBe(60);
    expect(run()).toMatchObject({ sandbox: sandbox({ savedTurns: 1 }), stops: [] });
    expect(occurrence()).toMatchObject({
      attempt: 2,
      isAttemptOpen: true,
      delay: null,
      inputs: { sandbox: "sb1" },
    });
    expect(commands()).toEqual(["npm test"]);
  });

  test("for 10 minutes: nothing else goes to it, and it waits to be left", async () => {
    const { clock, work, look, invocation, next } = await silent();
    await clock.advance(600_000);
    expect((await work())!.again).toBeUndefined();
    expect(invocation().commands).toBe("abandoned");
    expect(await look()).toBeNull();
    expect(next.calls.filter((call) => /^(prepare|put|sandbox) /.test(call))).toEqual([]);
  });
});

test("the time ends while another agent works for it: both stop, all of it counts, and only the stop is left", async () => {
  const place = await working([{ delegate: "reviewer", prompt: "Review.", turn: [bash] }]);
  expect(place.commands()).toEqual(["npm test"]);
  const waiting = [1, 2].map(() => place.host.beginDelegation({ agent: "reviewer" }));
  const reserve = { run: "r1", version: 2, minutes: 1, costMicroUsd: 20_000_000 };
  expect(await place.runReserve.set(reserve)).toEqual({ kind: "set" });
  await place.clock.advance(50_000);
  expect(await Promise.all(waiting)).toMatchObject([{ kind: "begun" }, { kind: "refused" }]);
  await place.first;
  expect((await place.work())!.again).toBeUndefined();

  const { delegations, ...invocation } = place.invocation();
  expect(invocation).toMatchObject({ end: { cause: "reserve-time" }, commands: "stopped" });
  expect(delegations).toMatchObject([
    { outcome: "interrupted", session: { session: "session-2" } },
    { outcome: "interrupted", session: null },
  ]);
  expect([...place.grants.granted]).toEqual([]);
  expect(place.occurrence()).toMatchObject({
    isAttemptOpen: true,
    delay: null,
    // The message of each one, and the one that Pi writes when it is stopped.
    spent: { seconds: 60, costMicroUsd: 20_000, unknownMessages: 1 },
  });
  expect(place.run().stops).toMatchObject([
    { position: null, causes: [{ code: "reserve-exhausted" }] },
  ]);
  expect(await place.look()).toBeNull();
});
