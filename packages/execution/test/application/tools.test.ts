import { afterEach, describe, expect, test, vi } from "vitest";
import type { Failed } from "../../src/application/agent-port.ts";
import type { Move } from "../doubles/agent-script.ts";
import { occurrence } from "../invocation.ts";
import { factory, flush, secret } from "./ceasing.ts";

const hangs: Move = { hang: true };
const activity = { unit: "u1", run: "r1", position: "0", attempt: 2 };
const failed = (text: string): Failed => ({ kind: "failed", text });
const unavailable = "This tool is not available now.";
const silent = failed("The sandbox did not answer. Try again.");
const lost = failed(
  "The command ran, or began to, and its answer was lost. Check before you repeat it.",
);

/** An agent in its turn, that does only what the test asks of `host`. */
async function working() {
  const place = factory([hangs]);
  const controller = place.controller();
  const attended = await controller.begin();
  const { host } = attended;
  const begin = async (tool = "bash") => {
    const answer = await host.beginCall({ tool, delegation: null, inScript: false });
    if (answer.kind === "refused") throw new Error(answer.text);
    return answer.call;
  };
  const bash = async (command: string, seconds: number | null = null) =>
    await host.run({ call: await begin(), command, seconds });
  return { ...place, ...controller, ...attended, begin, bash };
}
type Working = Awaited<ReturnType<typeof working>>;

afterEach(() => vi.restoreAllMocks());

test("a call is recorded before it acts, and at its end", async () => {
  const { begin, host, kept, clock } = await working();
  expect(await begin("mcp__docs__search")).toBe("i1/1");
  expect(await host.beginCall({ tool: "read", delegation: "d1", inScript: true })).toEqual({
    kind: "begun",
    call: "i1/2",
  });
  await clock.advance(1000);
  await host.endCall("i1/1");
  expect(kept.calls.get("i1")).toEqual([
    {
      number: 1,
      delegation: null,
      tool: "mcp__docs__search",
      endedAt: "2026-12-30T10:00:01.000Z",
      mayRun: false,
    },
    { number: 2, delegation: "d1", tool: "read", endedAt: null, mayRun: true },
  ]);
  // One that ended, or never began, has no end more.
  await host.endCall("i1/1");
  await host.endCall("i1/9");
  expect(kept.calls.get("i1")).toHaveLength(2);
});

describe("a command", () => {
  test("goes to the sandbox as the shell of the agent, in its folder", async () => {
    const { bash, results, ran } = await working();
    results.set("npm test 2>/dev/null", { exitCode: 3, stdout: "one\n", stderr: "lost" });
    expect(await bash("npm test 2>/dev/null")).toEqual({
      kind: "finished",
      exitCode: 3,
      output: new Uint8Array(Buffer.from("one\n")),
      dropped: 0,
    });
    expect(ran).toMatchObject([
      {
        resource: "sb1",
        // What it leaves running goes on.
        invocation: "i1",
        argv: ["bash", "-c", 'exec bash -c "$1" 2>&1', "bash", "npm test 2>/dev/null"],
        cwd: "/workspace",
        seconds: 120,
      },
    ]);
  });

  test("keeps the last 128 KiB of the output", async () => {
    const { bash, results } = await working();
    results.set("yes", { exitCode: 0, stdout: "x".repeat(131_072 + 5) });
    const answer = await bash("yes");
    expect(answer).toMatchObject({ kind: "finished", dropped: 5 });
    expect(answer).toHaveProperty("output.length", 131_072);
  });

  test("its time is what was asked, up to what is left of the turn", async () => {
    const { bash, results, ran, runs, clock } = await working();
    results.set("x", { timedOut: true, stdout: "so far" });
    expect(await bash("x", 300)).toEqual({
      kind: "timed-out",
      seconds: 300,
      output: new Uint8Array(Buffer.from("so far")),
      dropped: 0,
    });
    const spent = { seconds: 5200, costMicroUsd: 0, unknownMessages: 0 };
    runs.update("r1", (current) => ({ ...current, occurrences: [occurrence({ spent })] }));
    await clock.advance(30_500);
    await bash("x");
    await bash("x", 1000);
    await bash("x", 5);
    // The limit came, and the supervisor did not look yet.
    runs.update("r1", (current) => ({ ...current, reserve: { ...current.reserve, minutes: 0 } }));
    await bash("x");
    expect(ran.map(({ seconds }) => seconds)).toEqual([300, 120, 170, 5, 1]);
  });

  test("does not start, or its answer is lost", async () => {
    const { bash, results, operation } = await working();
    results.set("x", { notStarted: "bash: no such file" });
    expect(await bash("x")).toEqual(failed("bash: no such file"));
    const going = bash("sleep");
    await flush();
    operation.loseAnswer("sb1", "i1/2");
    expect(await going).toEqual(lost);
  });

  test("stops when the harness gives it up", async () => {
    const { bash, host, kept } = await working();
    const going = bash("sleep");
    await flush();
    await host.cancelCall("i1/1");
    expect(await going).toMatchObject({ kind: "interrupted" });
    await host.endCall("i1/1");
    expect(kept.calls.get("i1")).toMatchObject([{ mayRun: false }]);
    // It ended: there is nothing to stop.
    await host.cancelCall("i1/1");
  });

  test("the same call goes out once, whatever it brings again", async () => {
    const { host, begin, ran, results } = await working();
    results.set("one", { exitCode: 0, stdout: "one" });
    const call = await begin();
    const first = host.run({ call, command: "one", seconds: null });
    const second = host.run({ call, command: "two", seconds: null });
    expect(await second).toEqual(await first);
    expect(ran).toHaveLength(1);
  });

  test("a call that ends before the answer of its command leaves something running", async () => {
    const { host, begin, kept } = await working();
    const call = await begin();
    const going = host.run({ call, command: "sleep", seconds: null });
    await host.endCall(call);
    expect(kept.calls.get("i1")).toMatchObject([{ endedAt: expect.any(String), mayRun: true }]);
    await host.cancelCall(call);
    expect(await Promise.race([going, flush()])).toBeUndefined();
  });
});

describe("a file", () => {
  test("goes there and back", async () => {
    const { host, begin } = await working();
    const call = await begin("edit");
    const file = { call, path: "/workspace/a/b.txt" };
    expect(await host.readFile(file)).toEqual({ kind: "missing" });
    const content = Buffer.from("text");
    expect(await host.writeFile({ ...file, content })).toEqual({ kind: "written" });
    expect(await host.readFile(file)).toEqual({ kind: "read", content: new Uint8Array(content) });
    expect(await host.readFile({ call, path: "/workspace/a" })).toEqual(
      failed("/workspace/a is a folder. Use bash to list it."),
    );
  });

  test("of more than 8 MiB, or that the sandbox denies", async () => {
    const { host, begin, operation } = await working();
    const file = { call: await begin("read"), path: "/x" };
    const read = vi.spyOn(operation, "readFile");
    read.mockResolvedValueOnce({ kind: "too-large", bytes: 8_388_609 });
    expect(await host.readFile(file)).toEqual(
      failed(
        "The file has 8388609 bytes, and read takes up to 8388608. Use bash to see a part of it.",
      ),
    );
    expect(read).toHaveBeenCalledWith({ resource: "sb1", path: "/x", maxBytes: 8_388_608 });
    const denied = { kind: "denied", detail: "/x: permission denied" } as const;
    read.mockResolvedValueOnce(denied);
    vi.spyOn(operation, "writeFile").mockResolvedValueOnce(denied);
    expect(await host.readFile(file)).toEqual(failed(denied.detail));
    const content = new Uint8Array();
    expect(await host.writeFile({ ...file, content })).toEqual(failed(denied.detail));
  });

  test("the call may end before the answer comes", async () => {
    const { host, begin, kept, log } = await working();
    const call = await begin("read");
    const answer = host.readFile({ call, path: "/workspace/x" });
    await host.endCall(call);
    expect(await answer).toEqual({ kind: "missing" });
    expect(kept.calls.get("i1")).toMatchObject([{ mayRun: false }]);
    expect(log).not.toHaveBeenCalled();
  });
});

describe("a sandbox that does not do what is asked", () => {
  const content = new Uint8Array();
  const acts: readonly [string, (place: Working, call: string) => Promise<unknown>, unknown][] = [
    ["run", ({ host }, call) => host.run({ call, command: "x", seconds: null }), lost],
    ["readFile", ({ host }, call) => host.readFile({ call, path: "/x" }), silent],
    ["writeFile", ({ host }, call) => host.writeFile({ call, path: "/x", content }), silent],
    ["cancelCall", ({ host }, call) => host.cancelCall(call), undefined],
  ];
  describe.each(acts)("%s", (name, act, answer) => {
    test.each(["disconnect", "end"] as const)("%s, and it lives: a tool error", async (trouble) => {
      const place = await working();
      const call = await place.begin();
      place.operation[trouble]("sb1");
      expect(await act(place, call)).toEqual(answer);
      expect(place.invocation().end).toBeNull();
      // Only a command goes on without an answer.
      await place.host.endCall(call);
      expect(place.kept.calls.get("i1")).toMatchObject([{ mayRun: name === "run" }]);
      expect(
        await place.host.beginCall({ tool: "bash", delegation: null, inScript: false }),
      ).toEqual({ kind: "begun", call: "i1/2" });
    });
    test.each([
      ["verifying", "sandbox-silent", { isSilent: true }],
      ["ceased", "sandbox-lost", { isLost: true }],
    ] as const)("%s: the end", async (kind, cause, sandbox) => {
      const place = await working();
      const call = await place.begin();
      place.operation.disconnect("sb1");
      place.situation.situations.set("sb1", { kind });
      expect(await act(place, call)).toEqual(answer);
      expect(place.invocation().end).toMatchObject({ cause });
      expect(place.run().sandbox).toMatchObject(sandbox);
      expect(place.woken).toEqual(["invocation/i1"]);
      await place.first;
      expect((await place.work())!.again).toBe(kind === "ceased" ? undefined : 30);
      expect(place.occurrence().isAttemptOpen).toBe(kind === "verifying");
    });
  });

  test("while the invocation ends, who ends it asks about the sandbox", async () => {
    const place = await working();
    const going = place.bash("sleep");
    await flush();
    place.supervisor.halt();
    const verify = vi.spyOn(place.situation, "verify");
    place.operation.disconnect("sb1");
    expect(await going).toEqual(lost);
    expect(verify).not.toHaveBeenCalled();
  });
});

describe("the tools of the Factory", () => {
  const read = (call: string, input = {}) =>
    ({ call, tool: "readTracker", input: { reference: "#7", ...input } }) as const;

  test("go to their owners, with the activity and the call", async () => {
    const { host, begin, tool, ticketReading, changeTools } = await working();
    tool.resolve();
    ticketReading.items.set("#7", "The button is blue.");
    expect(await host.factoryTool(read(await begin("readTracker"), { offset: 4 }))).toEqual({
      kind: "answered",
      text: "button is blue.",
    });
    await host.factoryTool(read(await begin("readTracker")));
    const call = await begin("requestPreservation");
    changeTools.isSilent = true;
    expect(await host.factoryTool({ call, tool: "requestPreservation", input: {} })).toEqual(
      failed("Your commits could not be saved now. Go on, and try again later."),
    );
    expect(ticketReading.asked).toEqual([
      { ...activity, call: "i1/1", reference: "#7", offset: 4 },
      { ...activity, call: "i1/2", reference: "#7", offset: 0 },
    ]);
    expect(changeTools.asked).toEqual([{ ...activity, call: "i1/3", sandbox: "sb1" }]);
  });

  test("the same call goes to the owner once, and the end waits for the last answer", async () => {
    const { host, begin, tool, ticketReading, supervisor, woken } = await working();
    const calls = [await begin("readTracker"), await begin("readTracker")];
    const answers = [calls[0]!, calls[0]!, calls[1]!].map((call) => host.factoryTool(read(call)));
    expect(supervisor.isAwaitingTool()).toBe(true);
    tool.resolve();
    const [first, again] = await Promise.all(answers);
    expect(again).toEqual(first);
    expect(ticketReading.asked).toHaveLength(2);
    expect(supervisor.isAwaitingTool()).toBe(false);
    expect(woken).toEqual(["invocation/i1"]);
  });
});

describe("refused, and nothing goes out", () => {
  const ways: readonly [string, (place: Working) => unknown][] = [
    ["after the end was asked for, and only recorded", ({ require }) => require()],
    ["after it was told to stop", ({ supervisor }) => supervisor.halt()],
    [
      "at a level that does not let it go on",
      ({ runs }) =>
        runs.update("r1", (run) => ({ ...run, level: { version: 1, level: "interrupted" } })),
    ],
    [
      "while the Installation holds what is under way",
      ({ kept }) => void Object.assign(kept, { restriction: { start: true, finish: true } }),
    ],
  ];
  test.each(ways)("%s", async (_name, stop) => {
    const place = await working();
    place.tool.resolve();
    const { host, begin, operation, ticketReading, kept } = place;
    const call = await begin();
    const read = vi.spyOn(operation, "readFile");
    const write = vi.spyOn(operation, "writeFile");
    stop(place);
    expect(await host.beginCall({ tool: "read", delegation: null, inScript: false })).toEqual({
      kind: "refused",
      text: unavailable,
    });
    const content = new Uint8Array();
    const answers = await Promise.all([
      host.run({ call, command: "x", seconds: null }),
      host.readFile({ call, path: "/x" }),
      host.writeFile({ call, path: "/x", content }),
      host.factoryTool({ call, tool: "readTracker", input: { reference: "#7" } }),
      host.beginDelegation({ agent: "reviewer" }),
    ]);
    expect(answers).toEqual([
      ...Array.from({ length: 4 }, () => failed(unavailable)),
      { kind: "refused", text: unavailable },
    ]);
    expect(place.commands()).toEqual([]);
    expect(ticketReading.asked).toEqual([]);
    expect([read.mock.calls, write.mock.calls]).toEqual([[], []]);
    expect(kept.calls.get("i1")).toHaveLength(1);
    expect(place.invocation().delegations).toEqual([]);
  });

  test("a call that did not begin", async () => {
    const { host, commands } = await working();
    expect(await host.run({ call: "i1/1", command: "x", seconds: null })).toEqual(
      failed(unavailable),
    );
    expect(commands()).toEqual([]);
  });

  test("suspended, it goes on", async () => {
    const { runs, kept, begin } = await working();
    runs.update("r1", (run) => ({ ...run, level: { version: 1, level: "suspended" } }));
    Object.assign(kept, { restriction: { start: true, finish: false } });
    expect(await begin()).toBe("i1/1");
  });
});

test("the credential is in nothing that is recorded, told or answered", async () => {
  const place = await working();
  const { host, begin, tool, kept, log } = place;
  tool.resolve();
  const call = await begin();
  const answers = [
    await host.readFile({ call, path: "/x" }),
    await host.factoryTool({ call, tool: "readTracker", input: { reference: "#7" } }),
    await host.beginDelegation({ agent: "reviewer" }),
    await host.nextProfile({ delegation: "d1", failure: null }),
  ];
  expect(answers.at(-1)).toEqual({ kind: "use", index: 0 });
  const seen = [answers, [...kept.runs], [...kept.calls], log.mock.calls];
  expect(JSON.stringify(seen)).not.toContain(secret);
});
