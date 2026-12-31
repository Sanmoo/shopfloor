import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { expect, onTestFinished, test, vi } from "vitest";
import { begin, orderFor, readyPi } from "./pi.ts";

const aboutCalls = (asked: readonly string[]) =>
  asked.filter((what) => !what.startsWith("counted"));
const bash = (command: string) => fauxToolCall("bash", { command });

/** The Controller answers `beginCall` when `answer` is called, and not before. */
function delayBegin({ host, asked }: Pick<Awaited<ReturnType<typeof readyPi>>, "host" | "asked">) {
  const { ...usual } = host;
  const { promise, resolve: answer } = Promise.withResolvers<void>();
  host.beginCall = async (call) => {
    const begun = await usual.beginCall(call);
    await promise;
    asked.push("answered");
    return begun;
  };
  const isAsked = () => vi.waitUntil(() => asked.includes("begin i1/1 bash"), { timeout: 5000 });
  return { answer, isAsked };
}

test("a call only acts after the Controller begins it, and always ends", async () => {
  const pi = await readyPi();
  const { answer, isAsked } = delayBegin(pi);
  const end = pi.turn([[bash("ls")]]);
  await isAsked();
  answer();
  expect(await end).toEqual({ kind: "nothing-delivered" });
  expect(pi.asked).toEqual([
    // What was spent goes before each call.
    "counted 1",
    "begin i1/1 bash",
    "answered",
    "run i1/1 ls null",
    "end i1/1",
    "counted 1",
  ]);
});

test("a call that the Controller refuses does not act, and the agent reads why", async () => {
  const { use, host, asked } = await readyPi();
  host.beginCall = async () => ({ kind: "refused", text: "This task has to end now." });
  expect(await use("bash", { command: "ls" })).toMatchObject({
    text: "This task has to end now.",
    isError: true,
  });
  expect(asked).toEqual(["counted 1", "counted 1"]);
});

test("asked to stop, it interrupts the commands that run, and each one ends", async () => {
  const { turn, agent, host, asked } = await readyPi();
  const { ...usual } = host;
  const running = new Map<string, () => void>();
  host.run = async (request) => {
    const answer = await usual.run(request);
    if (request.command === "quick") return answer;
    await new Promise<void>((resolve) => running.set(request.call, resolve));
    return { kind: "interrupted", output: Buffer.from(""), dropped: 0 };
  };
  host.cancelCall = async (call) => {
    await usual.cancelCall(call);
    running.get(call)?.();
  };
  const end = turn([[bash("quick")], [bash("a"), bash("b")]]);
  await vi.waitUntil(() => running.size === 2, { timeout: 5000 });
  await agent.stop();
  expect(await end).toEqual({ kind: "stopped" });
  const calls = aboutCalls(asked);
  // Each one looks for its output in the disk before it ends: any of the two may be the first.
  const ends = calls.splice(-2).toSorted();
  expect([...calls, ...ends]).toEqual([
    "begin i1/1 bash",
    "run i1/1 quick null",
    "end i1/1",
    "begin i1/2 bash",
    "begin i1/3 bash",
    "run i1/2 a null",
    "run i1/3 b null",
    "cancel i1/2",
    "cancel i1/3",
    "end i1/2",
    "end i1/3",
  ]);
});

test("asked to stop before the Controller begins a call, it never runs", async () => {
  const pi = await readyPi();
  const { answer, isAsked } = delayBegin(pi);
  const end = pi.turn([[bash("ls")]]);
  await isAsked();
  const stopped = pi.agent.stop();
  answer();
  await stopped;
  expect(await end).toEqual({ kind: "stopped" });
  expect(aboutCalls(pi.asked)).toEqual(["begin i1/1 bash", "answered", "end i1/1"]);
});

test("asked to stop while a turn begins, it asks nothing of the model", async () => {
  const events: string[] = [];
  const bridge: ExtensionFactory = (api) => {
    api.on("session_shutdown", () => void events.push("shutdown"));
  };
  const { turn, agent, faux } = await readyPi({}, { extensions: [bridge] });
  const end = turn().then(({ kind }) => events.push(kind));
  await agent.stop();
  await end;
  expect(events).toEqual(["stopped", "shutdown"]);
  expect(faux.state.callCount).toBe(0);
});

test("tells each message once, with its cost, also one that brings no call", async () => {
  const { turn, counted } = await readyPi();
  await turn([[fauxText("I look first."), bash("ls")]]);
  await turn([], { kind: "correct", text: "Go on." });
  expect(counted).toHaveLength(3);
  expect(new Set(counted.map(({ id }) => id)).size).toBe(3);
  for (const message of counted) {
    expect(message).toMatchObject({ delivers: false, delegation: null });
    expect(message.costMicroUsd).toBeGreaterThan(0);
  }
});

test("tells what was spent before the turn ends, although no tool ran", async () => {
  // The model gave a call that Pi refuses by its form: it never comes to the door.
  const { turn, asked } = await readyPi();
  await turn([[fauxToolCall("bash", {})], fauxAssistantMessage("Nothing.")], begin());
  expect(asked).toEqual(["counted 1", "counted 1"]);
});

test("tells what Pi spent to summarize a long session, before the turn ends", async () => {
  const { turn, faux, counted } = await readyPi();
  const model = faux.getModel();
  // Pi keeps the last 20 000 tokens, and summarizes when fewer than 16 384 are free.
  model.contextWindow = 60_000;
  await turn([], begin("a ".repeat(50_000)));
  await turn([fauxAssistantMessage("Done.")], begin("b ".repeat(50_000)));
  expect(faux.state.callCount).toBe(3);
  // The summary does not say its model, and still has a price.
  const known = { costMicroUsd: expect.any(Number) };
  expect(counted).toMatchObject([known, known, known]);
});

test("a script only has the tools of the agent, and each call asks the Controller", async () => {
  const agent = { ...orderFor("").agent, tools: ["bash" as const] };
  const { use, host, asked } = await readyPi({ agent });
  const { ...usual } = host;
  host.beginCall = async (call) => {
    const begun = await usual.beginCall(call);
    return begun.kind === "begun" && begun.call === "i1/3"
      ? { kind: "refused", text: "This task has to end now." }
      : begun;
  };
  const code = `const lines = [ALL_TOOLS.map(({ name }) => name).join(" ")];
    lines.push((await tools.bash({ command: "a" })).output);
    for (const name of ["bash", "read"]) {
      try { await tools[name]({ command: "b" }); } catch (error) { lines.push(error.message.split(". ")[0]); }
    }
    lines.push(typeof models);
    text(lines.join("; "));`;
  const { content } = await use("codemode", { code });
  expect(content.at(-1)).toEqual({
    type: "text",
    text: "bash deliverResult; done; This task has to end now.; tools.read does not exist; undefined",
  });
  expect(aboutCalls(asked)).toEqual([
    "begin i1/1 codemode",
    "begin i1/2 bash in a script",
    "run i1/2 a null",
    "end i1/2",
    "begin i1/3 bash in a script",
    "end i1/1",
  ]);
});

test("a script ends only after the commands that it left running", async () => {
  const { turn, host, asked, faux } = await readyPi();
  const { ...usual } = host;
  const runs = Promise.withResolvers<void>();
  const interrupted = Promise.withResolvers<void>();
  host.run = async (request) => {
    await usual.run(request);
    runs.resolve();
    await interrupted.promise;
    return { kind: "interrupted", output: Buffer.from(""), dropped: 0 };
  };
  host.readFile = async () => {
    await runs.promise;
    return { kind: "read", content: Buffer.from("content") };
  };
  // The Controller takes some time to interrupt it.
  const cancelled = Promise.withResolvers<void>();
  host.cancelCall = async (call) => {
    await usual.cancelCall(call);
    cancelled.resolve();
  };
  const code = `tools.bash({ command: "sleep 60" }); await tools.read({ path: "a.ts" });`;
  const end = turn([[fauxToolCall("codemode", { code })]]);
  await cancelled.promise;
  // Enough for the next request, if nothing held it.
  for (let turns = 0; turns < 100; turns += 1) await new Promise(setImmediate);
  expect(faux.state.callCount).toBe(1);
  interrupted.resolve();
  await end;
  expect(aboutCalls(asked)).toEqual([
    "begin i1/1 codemode",
    "begin i1/2 bash in a script",
    "run i1/2 sleep 60 null",
    "begin i1/3 read in a script",
    "end i1/3",
    "cancel i1/2",
    "end i1/2",
    "end i1/1",
  ]);
});

test("a long command makes no request to the model", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const { turn, faux, host } = await readyPi();
  const { ...usual } = host;
  const answer = Promise.withResolvers<void>();
  let runs = false;
  host.run = async (request) => {
    runs = true;
    await answer.promise;
    return await usual.run(request);
  };
  // Pi would find it cheaper to keep the cache of this one than to lose it.
  const model = faux.getModel();
  model.promptCache = { short: 300 };
  model.cost = { input: 1000, output: 1, cacheRead: 1, cacheWrite: 1000 };
  const end = turn([[bash("npm test")]]);
  await vi.waitUntil(() => runs, { timeout: 5000 });
  await vi.advanceTimersByTimeAsync(600_000);
  expect(faux.state.callCount).toBe(1);
  answer.resolve();
  await end;
});
