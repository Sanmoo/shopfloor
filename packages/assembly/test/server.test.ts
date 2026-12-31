import { once } from "node:events";
import { stat } from "node:fs/promises";
import { connect } from "node:net";
import { text } from "node:stream/consumers";
import { setImmediate } from "node:timers/promises";
import type { NoAnswer } from "@factory/cli/module";
import { describe, expect, test, vi, type TestContext } from "vitest";
import { callController } from "../src/client.ts";
import { installationFor, withAnother } from "./installation.ts";

/** A Controller with a module of the test that has these functions, and how to call them as the CLI does. */
async function attending(
  t: TestContext,
  acts: Record<string, (argument: unknown) => Promise<unknown>>,
  life: object = {},
) {
  const installation = await installationFor(t);
  const { clock, socket, start } = installation;
  const exposed = [
    ...Object.keys(acts).map((name) => `test-acts.${name}`),
    "configuration-hold.whileUnchanged",
    "test-acts.forgotten",
  ];
  const controller = start(withAnother(() => ({ testActs: acts, ...life }), exposed));
  await controller.started();
  const call = (name: string, argument?: unknown, release = "0.1.0") =>
    callController({ socket, release, clock, seconds: 30 }, name, argument);
  /** What the CLI learns when there is no answer. */
  const failure = async (...asked: Parameters<typeof call>) => {
    const { reason, release } = await call(...asked).then(
      (answer) => expect.unreachable(`answered ${JSON.stringify(answer)}`),
      (error: NoAnswer) => error,
    );
    return { reason, release };
  };
  return { ...installation, controller, call, failure };
}

/** The end of the test, and what every Controller does at its own. */
async function stopped({ controller }: Awaited<ReturnType<typeof attending>>) {
  await controller.stop();
  expect(await controller.code).toBe(0);
}

test("a function of a module answers through the socket, which is only of its owner", async (t) => {
  const answer = { kind: "given", text: "não", at: null };
  const installation = await attending(t, {
    give: async (argument) => ({ ...answer, argument }),
  });
  const { socket, call, logged } = installation;

  const argument = { command: { id: "1-1", author: "ops" } };
  expect(await call("test-acts.give", argument)).toEqual({ ...answer, argument });
  expect(await call("test-acts.give")).toEqual({ ...answer, argument: null });
  // It attends a moment before the permission changes. The Controller only says that it started after that.
  while (!logged().some(({ code }) => code === "controller-started")) await setImmediate();
  expect((await stat(socket)).mode & 0o777).toBe(0o600);
  await stopped(installation);
});

test("another Release learns which one the Controller is, and nothing runs", async (t) => {
  const give = vi.fn<() => Promise<object>>(async () => ({ kind: "given" }));
  const installation = await attending(t, { give });

  const refused = { reason: "other-release", release: "0.1.0" };
  expect(await installation.failure("test-acts.give", null, "0.2.0")).toEqual(refused);
  // Also of a function that only the other one has.
  expect(await installation.failure("test-acts.newer", null, "0.2.0")).toEqual(refused);
  expect(give).not.toHaveBeenCalled();
  await stopped(installation);
});

test("only the functions of the list are exposed, and never one that holds a mutex", async (t) => {
  const installation = await attending(t, {});
  const { failure } = installation;

  const refused = { reason: "not-exposed", release: null };
  // It exists, but is not in the list; it is in the list, but holds a mutex; no module has it; it is of every object.
  expect(await failure("installation-control.stop")).toEqual(refused);
  expect(await failure("configuration-hold.whileUnchanged")).toEqual(refused);
  expect(await failure("test-acts.forgotten")).toEqual(refused);
  expect(await failure("constructor.name")).toEqual(refused);
  await stopped(installation);
});

test("a defect goes to the log, and the server goes on attending", async (t) => {
  let isBroken = true;
  const installation = await attending(t, {
    async give() {
      if (isBroken) throw new Error("broken");
      return { kind: "given" };
    },
  });
  const { failure, call, logged } = installation;

  expect(await failure("test-acts.give")).toEqual({ reason: "failed", release: null });
  expect(logged()).toContainEqual({
    code: "request-failed",
    module: "assembly",
    function: "test-acts.give",
    error: expect.stringContaining("Error: broken\n    at ") as string,
  });
  isBroken = false;
  expect(await call("test-acts.give")).toEqual({ kind: "given" });
  await stopped(installation);
});

test("one that asks while another is attended does not wait for it", async (t) => {
  const { promise: hasBegun, resolve: begin } = Promise.withResolvers<void>();
  const { promise: canEnd, resolve: end } = Promise.withResolvers<void>();
  const installation = await attending(t, {
    async wait() {
      begin();
      await canEnd;
      return { kind: "late" };
    },
    give: async () => ({ kind: "given" }),
  });

  const waiting = installation.call("test-acts.wait");
  await hasBegun;
  expect(await installation.call("test-acts.give")).toEqual({ kind: "given" });
  end();
  expect(await waiting).toEqual({ kind: "late" });
  await stopped(installation);
});

const head = "POST /test-acts/give HTTP/1.1\r\nHost: a\r\nx-factory-release: 0.1.0\r\n";

describe("a client that does not behave", () => {
  test("leaves in the middle of the body: nothing runs, and the server goes on", async (t) => {
    const give = vi.fn<() => Promise<object>>(async () => ({ kind: "given" }));
    const installation = await attending(t, { give });

    const client = connect(installation.socket);
    client.end(`${head}Content-Length: 9\r\n\r\n{}`);
    client.resume();
    await once(client, "close");
    expect(give).not.toHaveBeenCalled();
    expect(await installation.call("test-acts.give")).toEqual({ kind: "given" });
    await stopped(installation);
  });

  test("leaves before the answer: the act goes on, and so does the server", async (t) => {
    const { promise: hasBegun, resolve: begin } = Promise.withResolvers<void>();
    const { promise: canEnd, resolve: end } = Promise.withResolvers<void>();
    const give = vi.fn<() => Promise<object>>(async () => {
      begin();
      await canEnd;
      return { kind: "given" };
    });
    const installation = await attending(t, { give });

    const client = connect(installation.socket);
    client.write(`${head}Content-Length: 4\r\n\r\nnull`);
    await hasBegun;
    client.destroy();
    end();
    expect(await installation.call("test-acts.give")).toEqual({ kind: "given" });
    await stopped(installation);
    expect(installation.logged()).toMatchObject([
      { code: "controller-starting" },
      { code: "controller-started" },
    ]);
  });
});

describe("the exit", () => {
  /** Whoever arrives from now on does not find it. */
  async function isOut({ controller, failure }: Awaited<ReturnType<typeof attending>>) {
    await controller.stop();
    const isRefused = async () => (await failure("test-acts.forgotten")).reason === "dropped";
    await vi.waitUntil(isRefused, { interval: 1, timeout: 5000 });
  }

  /** A Controller with a function that was asked and only answers when the test says, and what happened. */
  async function leaving(t: TestContext, stop: () => Promise<void> = async () => {}) {
    const notes: string[] = [];
    const { promise: hasBegun, resolve: begin } = Promise.withResolvers<void>();
    const { promise: canEnd, resolve: end } = Promise.withResolvers<void>();
    const acts = {
      async give() {
        notes.push("asked");
        begin();
        await canEnd;
        notes.push("answered");
        return { kind: "given" };
      },
    };
    const life = {
      stop() {
        notes.push("stop");
        return stop();
      },
    };
    const installation = await attending(t, acts, life);
    // Accepted before the next one, and so before the end.
    const unfinished = connect(installation.socket);
    unfinished.write(`${head}Content-Length: 4\r\n\r\n`);
    const answer = installation.call("test-acts.give").catch((error: NoAnswer) => error.reason);
    await hasBegun;
    await isOut(installation);
    return { ...installation, notes, answer, end, unfinished };
  }

  test("delivers the answer in course before it stops the modules, and runs nothing else", async (t) => {
    const { controller, notes, answer, end, unfinished } = await leaving(t);
    unfinished.write("null");
    unfinished.resume();
    await once(unfinished, "close");
    expect(notes).toEqual(["asked"]);
    end();

    expect(await answer).toEqual({ kind: "given" });
    expect(await controller.code).toBe(0);
    expect(notes).toEqual(["asked", "answered", "stop"]);
  });

  test("delivers whole a large answer that the client is still reading", async (t) => {
    const large = "a".repeat(8 * 1024 * 1024);
    const installation = await attending(t, { give: async () => large });

    const client = connect(installation.socket);
    client.write(`${head}Content-Length: 4\r\n\r\nnull`);
    await once(client, "readable");
    await isOut(installation);

    expect((await text(client)).includes(`"${large}"`)).toBe(true);
    expect(await installation.controller.code).toBe(0);
  });

  test("waits 10 s for an answer that does not come, and 10 s more for a module that does not stop", async (t) => {
    const stuck = () => new Promise<void>(() => {});
    const { controller, clock, notes, answer, end } = await leaving(t, stuck);

    await clock.advance(9_999);
    expect(notes).toEqual(["asked"]);
    await clock.advance(1);
    expect(await answer).toBe("dropped");
    await vi.waitUntil(() => notes.at(-1) === "stop", { interval: 1, timeout: 5000 });
    let hasEnded = false;
    const code = controller.code.finally(() => (hasEnded = true));
    await clock.advance(9_999);
    expect(hasEnded).toBe(false);
    await clock.advance(1);
    expect(await code).toBe(0);
    end();
  });
});
