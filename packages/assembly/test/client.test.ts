import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { controlledClock } from "@factory/shared/controlled-clock";
import { expect, test, vi, type TestContext } from "vitest";
import { callController, isAttending } from "../src/client.ts";

/** A socket where the test does what the Controller would, and everything that arrived at it. */
async function socketFor(t: TestContext, attend: (connection: Socket) => void = () => {}) {
  const folder = await mkdtemp(join(tmpdir(), "client-"));
  const path = join(folder, "controller.sock");
  const clock = controlledClock("2026-12-24T10:00:00.000Z");
  const connections: Socket[] = [];
  let received = "";
  const server = createServer((connection) => {
    connections.push(connection);
    connection.on("error", () => {});
    connection.on("data", (more) => {
      received += more.toString();
      attend(connection);
    });
  });
  t.onTestFinished(async () => {
    connections.forEach((connection) => connection.destroy());
    server.close();
    await rm(folder, { recursive: true });
  });
  return {
    clock,
    controller: { socket: path, release: "0.1.0", clock },
    received: () => received,
    listen: () => once(server.listen(path), "listening"),
  };
}

test("a Controller that is stuck receives nothing, and the client gives up in 5 s", async (t) => {
  const { clock, controller, received, listen } = await socketFor(t);
  await listen();
  let isOver = false;
  const answer = isAttending(controller).finally(() => (isOver = true));
  while (!received().includes("\r\n\r\n")) await setImmediate();

  await clock.advance(4_999);
  expect(isOver).toBe(false);
  await clock.advance(1);
  expect(await answer).toBe(false);
  // Only a question that asks for nothing: what stayed in its line would run when it came back.
  expect(received()).toMatch(/^GET \/ HTTP/);
});

test("a Controller that is still starting is found when it begins to attend", async (t) => {
  const answered = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n";
  const { clock, controller, listen } = await socketFor(t, (connection) =>
    connection.end(answered),
  );
  let isOver = false;
  const answer = isAttending(controller).finally(() => (isOver = true));
  await clock.advance(1_000);
  expect(isOver).toBe(false);
  await listen();
  const andNow = async () => {
    await clock.advance(100);
    return isOver;
  };
  await vi.waitUntil(andNow, { interval: 1, timeout: 5000 });
  expect(await answer).toBe(true);
});

test.for([
  { name: "without an answer", said: "" },
  { name: "in the middle of it", said: 'HTTP/1.1 200 OK\r\nContent-Length: 99\r\n\r\n{"kind"' },
])("a connection that falls $name leaves the result unknown", async ({ said }, t) => {
  const { controller, received, listen } = await socketFor(t, (connection) => connection.end(said));
  await listen();

  const answer = callController({ ...controller, seconds: 30 }, "test-acts.give", { a: 1 });
  await expect(answer).rejects.toMatchObject({ reason: "dropped", release: null });
  expect(received()).toContain('{"a":1}');
});

test("an answer that does not come in time leaves the result unknown", async (t) => {
  const { clock, controller, received, listen } = await socketFor(t);
  await listen();
  let isOver = false;
  const answer = callController({ ...controller, seconds: 30 }, "test-acts.give")
    .catch((error: unknown) => error)
    .finally(() => (isOver = true));
  while (!received().includes("null")) await setImmediate();

  await clock.advance(29_999);
  expect(isOver).toBe(false);
  await clock.advance(1);
  expect(await answer).toMatchObject({ reason: "timed-out", release: null });
});
