import { expect, test } from "vitest";
import { createAsk } from "../../src/adapters/lizard/ask.ts";
import type { SandboxProvider } from "../../src/application/sandbox-provider.ts";
import { access, type Answer, lizard, type Request, sample, variant } from "../lizard.ts";

// What these tests prove is how the real SDK behaves. What answers is what the real Lizard answered once.

const createFrom = {
  resource: "89c5533d-d36b-4f17-bd3c-9bb340b7ad02",
  mark: "lizard-proofs",
  owner: { type: "work", unit: "lizard-proofs" },
  auxiliary: true,
  from: { snapshot: "snap-9aca44bc3a2b5564ef5999b1" },
} as const;
const { name: object } = sample("snapshot-created").request.body as { name: string };

type Call = Exclude<keyof SandboxProvider, "propagationMinutes" | "link" | "script" | "close">;
const ask = (provider: SandboxProvider, call: Call, given = access): Promise<unknown> =>
  ({
    account: () => provider.account(given),
    create: () => provider.create(given, createFrom),
    read: () => provider.read(given, "gasp-manage-xymm"),
    find: () => provider.find(given, "r1", []),
    end: () => provider.end(given, "gasp-manage-xymm"),
    save: () => provider.save(given, "aware-unveil-uw4z", object),
    readObject: () => provider.readObject(given, object),
  })[call]();
const calls: readonly Call[] = ["account", "create", "read", "find", "end", "save", "readObject"];

test.each<[string, Call, unknown]>([
  ["projects", "account", "reached"],
  ["key-refused", "account", "refused"],
  ["create-from-snapshot", "create", { kind: "created", instance: "deny-voyage-c1mw" }],
  ["read-alive", "read", "alive"],
  ["read-deleted", "read", "absent"],
  ["deleted", "end", "accepted"],
  ["snapshot-created", "save", { kind: "accepted" }],
  ["snapshots-listed", "readObject", { kind: "usable", snapshot: "snap-9aca44bc3a2b5564ef5999b1" }],
])("the sample %s, in `%s`", async (name, call, fact) => {
  const { answers, requests, keys, lines, provider } = await lizard();
  const { request, response } = sample(name);
  answers.push(response);
  // The construction starts from the size of the images, and what comes from one, from the size of the team.
  expect(await ask(provider, call, { ...access, size: "small" })).toEqual(fact);
  expect(requests).toEqual([request]);
  expect([...keys]).toEqual(["liz_marked-value"]);
  expect(lines.length).toBe(name === "key-refused" ? 1 : 0);
});

test("a sandbox of work has no end, and one that constructs an image is always small", async () => {
  const { answers, requests, provider } = await lizard();
  const auxiliary = sample("create-from-base");
  const work = sample("create-from-snapshot");
  answers.push(auxiliary.response, work.response);
  await provider.create(access, {
    ...createFrom,
    resource: "04d3f609-61f6-4dab-93f0-b63923e5c7a5",
    from: "construction",
  });
  await provider.create(access, { ...createFrom, auxiliary: false });
  const { onTimeout: _, ...body } = work.request.body as Record<string, unknown>;
  expect(requests).toEqual([
    auxiliary.request,
    {
      ...work.request,
      body: {
        ...body,
        size: "large",
        timeoutMs: 0,
        metadata: { ...(body["metadata"] as object), auxiliary: "no" },
      },
    },
  ]);
});

test("a key that does not see the project is of another account", async () => {
  const { answers, provider } = await lizard();
  answers.push(sample("projects").response);
  expect(await provider.account({ ...access, project: "prj_other" })).toBe("other");
});

test.each([
  ["creating", "alive"],
  ["starting", "alive"],
  ["running", "alive"],
  ["pausing", "alive"],
  ["paused", "alive"],
  ["resuming", "alive"],
  ["failed", "terminal"],
  ["stopped", "terminal"],
  ["error", "terminal"],
  ["crashed", "terminal"],
  ["deleted", "absent"],
])("a sandbox that is %s is %s", async (status, fact) => {
  const { answers, provider } = await lizard();
  answers.push(variant("read-alive", { status }));
  expect(await provider.read(access, "gasp-manage-xymm")).toBe(fact);
});

const listed = (fields: object): Answer => {
  const { status, body } = sample("snapshots-listed").response;
  return { status, body: (body as object[]).map((snapshot) => ({ ...snapshot, ...fields })) };
};

test.each([
  ["building", { status: "building" }, "not-yet"],
  ["warming", { status: "warming" }, "not-yet"],
  ["failed", { status: "failed" }, "absent"],
  ["paused", { status: "paused" }, "failed"],
  ["suspended", { status: "suspended" }, "failed"],
  ["of another name", { name: "factory-other" }, "absent"],
])("an object that is %s", async (_, fields, kind) => {
  const { answers, provider } = await lizard();
  answers.push(listed(fields));
  expect(await provider.readObject(access, object)).toEqual({ kind });
});

test("a state without a meaning concludes nothing, and the log has only the state", async () => {
  const { answers, lines, provider } = await lizard();
  answers.push(variant("read-alive", { status: "hibernating" }), listed({ status: "suspended" }));
  expect(await provider.read(access, "gasp-manage-xymm")).toBe("failed");
  expect(await provider.readObject(access, object)).toEqual({ kind: "failed" });
  const line = { code: "lizard-failed", at: "2026-12-30T10:00:00.000Z", module: "resources" };
  expect(lines.map((text) => JSON.parse(text))).toEqual([
    { ...line, call: "read", kind: "unanswered", reason: "an unknown state: hibernating" },
    { ...line, call: "readObject", kind: "unanswered", reason: "an unknown state: suspended" },
  ]);
});

const limit = { kind: "refused", cause: "limit" };
const failure = { kind: "refused", cause: "failure" };
const invalid = { kind: "refused", cause: "invalid" };
const unanswered = { kind: "unanswered" };
test.each<[number, string | null, create: object, save: object, end: string]>([
  [401, null, failure, failure, "refused"],
  [402, null, limit, limit, "refused"],
  [429, null, limit, limit, "refused"],
  [403, "SANDBOX_LIMIT_REACHED", limit, limit, "refused"],
  [403, "SANDBOX_RATE_LIMITED", limit, limit, "refused"],
  [403, "WORKSPACE_SANDBOX_LIMIT", limit, limit, "refused"],
  [403, "WORKSPACE_USAGE_LIMIT", limit, limit, "refused"],
  [403, "SANDBOX_SIZE_NOT_ALLOWED", limit, limit, "refused"],
  [403, "ACCOUNT_SNAPSHOTS_NOT_ALLOWED", limit, limit, "refused"],
  [403, "TRIAL_SANDBOX_LIFETIME", limit, limit, "refused"],
  [403, "SNAPSHOT_SCOPE", failure, failure, "refused"],
  [403, null, failure, failure, "refused"],
  [409, null, failure, failure, "refused"],
  [400, null, invalid, failure, "refused"],
  [422, null, invalid, failure, "refused"],
  [404, null, unanswered, unanswered, "accepted"],
  [408, null, unanswered, unanswered, "unanswered"],
  [500, null, unanswered, unanswered, "unanswered"],
  [503, "region_unavailable", unanswered, unanswered, "unanswered"],
])("an error %i, with the code %s", async (status, code, create, save, end) => {
  const { answers, requests, provider } = await lizard();
  const answer = variant("key-refused", { code }, status);
  answers.push(...calls.map(() => answer));
  const facts = [];
  for (const call of calls) facts.push(await ask(provider, call));
  const failed = { kind: "failed" };
  const account = status === 401 ? "refused" : "failed";
  expect(facts).toEqual([account, create, "failed", failed, end, save, failed]);
  // The SDK repeats none of them by itself.
  expect(requests.length).toBe(calls.length);
});

test.each<[string, Answer | null]>([
  ["a connection that falls", null],
  ["an answer that is not JSON", { status: 200, body: '{"accessToken":marked-token}' }],
  ["an answer out of form", { status: 200, body: { accessToken: "marked-token" } }],
  ["an answer that is null", { status: 200, body: null }],
  [
    "an answer that breaks the protocol",
    {
      status: 200,
      headers: { "content-length": "marked" },
      body: { accessToken: "marked-token" },
    },
  ],
])("%s concludes nothing, and does not go to the log", async (_, answer) => {
  const { answers, lines, provider } = await lizard();
  const conclusive = ["account", "create", "read", "find", "save", "readObject"] as const;
  if (answer !== null) answers.push(...conclusive.map(() => answer));
  const facts = [];
  for (const call of conclusive) facts.push(await ask(provider, call));
  const failed = { kind: "failed" };
  expect(facts).toEqual(["failed", unanswered, "failed", failed, unanswered, failed]);
  expect(lines.length).toBe(conclusive.length);
  expect(lines.join()).not.toContain("marked");
});

test.each<[string, Answer]>([
  ["a 404 of something on the way", { status: 404, body: "<html>Not Found</html>" }],
  ["a 404 with other words", { status: 404, body: { error: "Not Found" } }],
  ["null", { status: 200, body: null }],
  ["`deleted`, without which one", { status: 200, body: { status: "deleted" } }],
  ["another instance", variant("read-alive", { sandboxId: "i-8", status: "deleted" })],
  ["an instance without a state", variant("read-alive", { status: null })],
  ["a label out of form", variant("read-alive", { metadata: { resource: 7 } })],
])("%s does not prove that an instance is absent", async (_, answer) => {
  const { answers, lines, provider } = await lizard();
  const instance = "gasp-manage-xymm";
  answers.push(answer, { status: 200, body: [{ sandboxId: instance }] }, answer);
  expect(await provider.read(access, instance)).toBe("failed");
  expect(await provider.find(access, "r1", [])).toEqual({ kind: "failed" });
  expect(lines.length).toBe(2);
});

const { response: list } = sample("list");
const found = (sandboxId: string, resource: string) =>
  variant("read-alive", { sandboxId, metadata: { resource } });
const paths = (requests: readonly Request[]) => requests.map(({ path }) => path.split("/").at(-1));

test("an instance is found by its label, and the ones that have a Resource are not asked", async () => {
  const { answers, requests, provider } = await lizard();
  const known = ["dad-maze-kurp", "equip-vibrant-i40q"];
  const withoutLabels = variant("read-alive", {
    sandboxId: "decrease-skin-7zij",
    metadata: null,
  });
  answers.push(
    list,
    withoutLabels,
    sample("read-deleted").response,
    found("error-step-2tj1", "r1"),
  );
  expect(await provider.find(access, "r1", known)).toEqual({
    kind: "found",
    instance: "error-step-2tj1",
  });
  expect(requests[0]).toEqual(sample("list").request);
  expect(paths(requests.slice(1))).toEqual([
    "decrease-skin-7zij",
    "glide-style-b86g",
    "error-step-2tj1",
  ]);

  answers.push(
    list,
    variant("read-alive", { sandboxId: "decrease-skin-7zij", metadata: undefined }),
    found("glide-style-b86g", "r3"),
    found("error-step-2tj1", "r4"),
  );
  expect(await provider.find(access, "r1", known)).toEqual({ kind: "found", instance: null });
});

test("a search that could not read one instance concludes nothing", async () => {
  const { answers, provider } = await lizard();
  const refused = variant("key-refused", {}, 500);
  answers.push(list, found("dad-maze-kurp", "r2"), refused, found("glide-style-b86g", "r1"));
  expect(await provider.find(access, "r1", [])).toEqual({ kind: "failed" });
});

test("a search past its time asks nothing more", async () => {
  const { answers, requests, clock, provider } = await lizard();
  const slow = async () => {
    await clock.advance(30_000);
    return found("dad-maze-kurp", "r2");
  };
  const later = Array.from({ length: 10 }, () => found("i-7", "r1"));
  answers.push(list, slow, ...later);
  expect(await provider.find(access, "r1", [])).toEqual({ kind: "failed" });
  // While these go and come, the search receives its answer.
  for (const _ of later) await provider.read(access, "i-7");
  expect(paths(requests)).toEqual(["sandboxes", "dad-maze-kurp", ...later.map(() => "i-7")]);
});

/** An answer that waits for the test. */
function held() {
  const arrived = Promise.withResolvers<void>();
  const released = Promise.withResolvers<Answer>();
  const answer = () => {
    arrived.resolve();
    return released.promise;
  };
  return { answer, arrived: arrived.promise, release: released.resolve };
}

test.each<[Call, number, unknown]>([
  ["account", 30, "failed"],
  ["create", 120, unanswered],
  ["read", 30, "failed"],
  ["find", 30, { kind: "failed" }],
  ["end", 30, "unanswered"],
  ["save", 900, unanswered],
  ["readObject", 30, { kind: "failed" }],
])(
  "`%s` gives up after %i seconds, and what comes later is ignored",
  async (call, seconds, fact) => {
    const { answers, clock, lines, provider } = await lizard();
    const { answer, arrived, release } = held();
    answers.push(answer, sample("read-deleted").response);
    let given: unknown = "nothing";
    const asked = ask(provider, call).then((value) => (given = value));
    await arrived;
    await clock.advance(seconds * 1000 - 1);
    expect(given).toBe("nothing");
    await clock.advance(1);
    await asked;
    release(variant("key-refused", {}));
    expect(await provider.read(access, "i-7")).toBe("absent");
    expect(given).toEqual(fact);
    expect(lines.map((line) => (JSON.parse(line) as { reason: string }).reason)).toEqual([
      `no answer in ${seconds} seconds`,
    ]);
  },
);

const ran = sample("exec-finished").response;
type Transport = Awaited<ReturnType<typeof lizard>>["transport"];
test.each<[string, number, (transport: Transport) => Promise<unknown>]>([
  ["to start", 30, (transport) => transport.start()],
  ["a request that does not wait", 30, (transport) => transport.exchange({ text: "{}" })],
  ["a request that waits", 65, (transport) => transport.exchange({ name: "requests/1" }, 50)],
  ["to write a piece", 300, (transport) => transport.write("t1/0", new Uint8Array(1))],
  ["to read a piece", 300, (transport) => transport.read("t1/0", 1)],
])("in one sandbox, %s has %i seconds", async (_, seconds, work) => {
  const { answers, clock, transport } = await lizard();
  const { answer, arrived } = held();
  answers.push(answer);
  let failed = "";
  const asked = work(transport).catch((error: unknown) => (failed = String(error)));
  await arrived;
  await clock.advance(seconds * 1000 - 1);
  expect(failed).toBe("");
  await clock.advance(1);
  await asked;
  expect(failed).toBe(`Error: no answer in ${seconds} seconds`);
});

const execution = (cmd: readonly string[], envs: object, timeoutMs: number): Request => ({
  method: "POST",
  path: "/api/sandboxes/i-7/exec",
  body: { cmd, envs, timeoutMs },
});
const ready = '{"kind":"ready","version":"1","resource":"r1"}';
const answering = (stdout: string) => variant("exec-finished", { stdout });
const piece = (path: string, content: string): Request => ({
  method: "POST",
  path: "/api/sandboxes/i-7/files",
  body: { path, content: Buffer.from(content).toString("base64"), encoding: "base64" },
});

test("the program of an image serves what is in the folder of the image", async () => {
  const { answers, requests, provider, transport } = await lizard();
  const link = provider.link(access, "i-7", "r1", "installed");
  answers.push(ran, answering(ready), sample("file-written").response, answering(ready));
  expect(await link.start()).toEqual({ kind: "started" });
  expect(await link.hello()).toEqual({ kind: "ready", version: "1", resource: "r1" });
  await transport.write("requests/1", Buffer.from("{}"));
  await transport.exchange({ name: "requests/1" }, 20);
  const program = "/img/rootfs/factory/program";
  const socket = ["--socket", "/run/factory.sock"];
  const call = [program, "call", ...socket];
  const file = "/img/rootfs/factory/transfers/requests/1";
  expect(requests).toEqual([
    execution(
      [program, "serve", ...socket, "--root", "/img/rootfs", "--resource", "r1", "--detach"],
      {},
      30_000,
    ),
    execution(call, { FACTORY_REQUEST: '{"op":"hello"}' }, 30_000),
    piece(file, "{}"),
    execution(call, { FACTORY_REQUEST_FILE: file }, 35_000),
  ]);
});

test("in an instance that did not come from an image, to start puts the program", async () => {
  const { answers, requests, provider } = await lizard();
  answers.push(sample("file-written").response, ran, ran);
  await provider.link(access, "i-7", "r1", "uploaded").start();
  const install = 'chmod 755 "$0.new" && mv -f "$0.new" "$0"';
  const serve = ["serve", "--socket", "/run/factory.sock", "--resource", "r1", "--detach"];
  expect(requests).toEqual([
    piece("/factory/program.new", "the program"),
    execution(["sh", "-c", install, "/factory/program"], {}, 30_000),
    execution(["/factory/program", ...serve], {}, 30_000),
  ]);
});

test("a command that Lizard cut has no answer, and not a code", async () => {
  const { answers, transport } = await lizard();
  const cut = "Lizard cut the command or its output";
  answers.push(sample("exec-truncated").response, variant("exec-finished", { exitCode: -1 }));
  await expect(transport.exchange({ text: "{}" })).rejects.toThrow(cut);
  await expect(transport.exchange({ text: "{}" })).rejects.toThrow(cut);
  answers.push(variant("exec-finished", { exitCode: 1, stderr: "connection refused\n" }));
  await expect(transport.exchange({ text: "{}" })).rejects.toThrow(
    "the program ended with 1: connection refused",
  );
});

test("a piece comes whole up to what was asked, and a body above every piece is cut", async () => {
  const { answers, requests, transport } = await lizard();
  const { response } = sample("file-read");
  const largest = new Uint8Array(8 * 1024 * 1024).fill(7);
  const endless = { status: 200, body: new Uint8Array(16 * 1024 * 1024) };
  answers.push(response, response, { status: 200, body: largest }, endless);
  expect(Buffer.from(await transport.read("t1/0", 6)).toString()).toBe("prova\n");
  await expect(transport.read("t1/0", 5)).rejects.toThrow("the piece has 6 bytes");
  expect((await transport.read("t1/0", largest.length)).length).toBe(largest.length);
  const all = transport.read("t1/0", Infinity).then(({ length }) => length);
  await expect(all).rejects.toThrow("UND_ERR_RES_EXCEEDED_MAX_SIZE");
  const path = `?${new URLSearchParams({ path: "/img/rootfs/factory/transfers/t1/0" })}`;
  expect(requests[0]).toEqual({ method: "GET", path: `/api/sandboxes/i-7/files${path}` });
});

test("the key does not go out in an error, wherever the SDK repeats it", async () => {
  const { answers, clock, lines, provider, transport } = await lizard();
  const key = access.key.trim();
  answers.push(variant("key-refused", { error: `no ${key}`, code: `the ${key}`, tier: key }, 429));
  await expect(transport.start()).rejects.toThrow(
    "no [secret]; name: LimitExceededError; tier: [secret]; status: 429; code: the [secret]",
  );
  // A header cannot have it, and the error of the `fetch` says which one it was.
  expect(await provider.account({ ...access, key: "liz_marked\nvalue\n" })).toBe("failed");
  expect(lines.map((line) => JSON.parse(line))).toEqual([
    expect.objectContaining({
      reason: 'Headers.append: "[secret]" is an invalid header value.',
    }),
  ]);
  const cause = Object.assign(new Error(`the ${key}`, { cause: `for ${key}` }), { header: key });
  const work = () => Promise.reject(new Error("fetch failed", { cause }));
  await expect(createAsk(clock, "http://127.0.0.1")(access.key, 30, work)).rejects.toThrow(
    "fetch failed; the [secret]; header: [secret]; for [secret]",
  );
});

test("a call that ended leaves no time to count, and its error is short", async () => {
  const { clock } = await lizard();
  const signals: (AbortSignal | undefined)[] = [];
  const sleep: typeof clock.sleep = (ms, signal) => {
    signals.push(signal);
    return clock.sleep(ms, signal);
  };
  const work = () => Promise.reject(new Error("a".repeat(10_000)));
  const asked = createAsk({ ...clock, sleep }, "http://127.0.0.1")(access.key, 30, work);
  await expect(asked).rejects.toThrow(/^a{500}$/);
  expect(signals.map((signal) => signal?.aborted)).toEqual([true]);
});

test("to close cuts what is on the way", async () => {
  const { answers, lines, provider } = await lizard();
  const { answer, arrived } = held();
  answers.push(answer);
  const asked = provider.read(access, "i-7");
  await arrived;
  await provider.close();
  expect(await asked).toBe("failed");
  expect(lines.join()).toContain("UND_ERR_DESTROYED");
});

test("without a key there is no request", async () => {
  const { requests, provider } = await lizard();
  const facts = [];
  for (const call of calls) facts.push(await ask(provider, call, { ...access, key: " \n" }));
  const failed = { kind: "failed" };
  expect(facts).toEqual(["refused", failure, "failed", failed, "refused", failure, failed]);
  expect(requests).toEqual([]);
});
