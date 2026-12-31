import { chmod, rename, rm, writeFile } from "node:fs/promises";
import { getEventListeners } from "node:events";
import { setImmediate } from "node:timers/promises";
import { expect, test, vi } from "vitest";
import { createPublicKey, verify } from "node:crypto";
import { createGitHub } from "../../src/github/index.ts";
import {
  failure,
  json,
  newKey,
  secondsOf,
  startProvider,
  today,
  tokenAt,
  type Sent,
} from "./provider.ts";

const read = { purpose: "on-demand", method: "GET", path: "/repos/a/b" } as const;
const cycle = { ...read, purpose: "periodic" } as const;
const query = { purpose: "on-demand", query: "query { rateLimit { cost } }" } as const;
const comment = {
  purpose: "effect",
  method: "POST",
  path: "/repos/a/b/issues/1/comments",
  body: { body: "hello" },
  confirm: async () => true,
} as const;
const limited = (time: string) => ({ kind: "not-done", reason: "limited", retryAt: today(time) });
const minute = 60_000;
const second = 1000;

test("1. two modules share one token, until 5 minutes before it expires", async () => {
  const provider = await startProvider();
  const { of } = await provider.open();
  const [steering, engineering] = [of("steering"), of("engineering")];
  await Promise.all([steering.rest(read), engineering.rest(read)]);

  expect(provider.sent.map(({ method, path, from }) => [method, path, from.module])).toEqual([
    ["GET", "/app/installations?per_page=100", null],
    ["POST", "/app/installations/7/access_tokens", null],
    ["GET", "/repos/a/b", "steering"],
    ["GET", "/repos/a/b", "engineering"],
  ]);
  await provider.clock.advance(54 * minute + 59 * second);
  await steering.rest(read);
  await provider.clock.advance(second);
  await steering.rest(read);

  expect(provider.asked().map(({ authorization }) => authorization)).toEqual(
    [1, 1, 1, 2].map((number) => `Bearer ${tokenAt(number)}`),
  );
  expect(provider.sent).toHaveLength(7);
});

test("2. a request for a token that fails does not hold the next one", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const { onToken } = provider;
  provider.onToken = () => Promise.reject(failure("ECONNRESET"));

  expect(await github.rest(read)).toEqual({
    kind: "not-done",
    reason: "token-unavailable",
    detail: "O GitHub não emitiu o token de acesso: a conexão caiu. A Factory tenta de novo.",
  });
  provider.onToken = onToken;
  await provider.clock.advance(minute);
  expect(await github.rest(read)).toMatchObject({ kind: "answered" });
});

test("3. the end of a quota closes only its bucket, and `periodic` leaves first", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  provider.onAsked = () =>
    json({}, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": secondsOf("10:25:00") });
  expect(await github.rest(read)).toEqual(limited("10:25:05"));
  expect(github.limiter.usage()).toMatchObject({
    credentials: [{ buckets: [{ bucket: "core", remaining: 0 }] }],
  });
  provider.onAsked = () => json({});

  await provider.clock.advance(25 * minute - 1);
  expect(await github.rest(cycle)).toEqual(limited("10:25:00"));
  expect(await github.rest(comment)).toEqual(limited("10:25:05"));
  expect(provider.asked()).toHaveLength(1);
  expect(await github.graphql(query)).toMatchObject({ kind: "answered" });

  await provider.clock.advance(1);
  expect(await github.rest(cycle)).toMatchObject({ kind: "answered" });
  await provider.clock.advance(5 * second - 1);
  expect(await github.rest(comment)).toEqual(limited("10:25:05"));
  await provider.clock.advance(1);
  expect(await github.rest(comment)).toMatchObject({ kind: "answered" });
});

test("4. a window survives the fall of the Controller", async () => {
  const provider = await startProvider();
  provider.onAsked = () => json({}, 403, { "retry-after": "600" });
  await (await provider.open()).rest(read);
  provider.onAsked = () => json({});

  await provider.clock.advance(3 * minute);
  const github = await provider.open();
  expect(await github.rest(cycle)).toEqual(limited("10:10:00"));
  expect(await github.graphql({ ...query, purpose: "periodic" })).toEqual(limited("10:10:00"));
  expect(await github.checkCredential()).toEqual({ kind: "limited", retryAt: today("10:10:05") });
  expect(provider.asked()).toHaveLength(1);

  await provider.clock.advance(7 * minute);
  expect(await github.rest(cycle)).toMatchObject({ kind: "answered" });
});

test("5. signals in a row wait longer, and only an answer starts over", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const secondary = () => json({ message: "You have exceeded a secondary rate limit." }, 403);
  const flying = Promise.withResolvers<void>();
  provider.onAsked = () => flying.promise.then(secondary);
  const replies = Promise.all([1, 2, 3, 4].map(() => github.rest(cycle)));
  await provider.left(4);
  flying.resolve();
  expect(await replies).toEqual(Array(4).fill(limited("10:01:00")));

  await provider.clock.advance(minute);
  expect(await github.rest(cycle)).toEqual(limited("10:03:00"));
  await provider.clock.advance(2 * minute);
  provider.onAsked = () => json({}, 502);
  expect(await github.rest(cycle)).toMatchObject({ reason: "server-error" });

  // The count is still 2, also after an answer of the `app` bucket.
  await provider.clock.advance(minute);
  expect(await github.checkCredential()).toEqual({ kind: "accepted" });
  provider.onAsked = secondary;
  expect(await github.rest(cycle)).toEqual(limited("10:08:00"));
  await provider.clock.advance(4 * minute);
  provider.onAsked = () => json({});
  expect(await github.rest(cycle)).toMatchObject({ kind: "answered" });
  provider.onAsked = secondary;
  expect(await github.rest(cycle)).toEqual(limited("10:09:00"));
});

test("6. four at the same time, and the first vacancy is of `periodic`", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const answers: (() => void)[] = [];
  provider.onAsked = () => new Promise((resolve) => answers.push(() => resolve(json({}))));
  const replies = [1, 2, 3, 4].map(() => github.rest(read));
  await provider.left(4);

  await provider.clock.advance(second);
  const confirm = vi.fn<() => Promise<boolean>>(async () => true);
  replies.push(github.rest({ ...comment, confirm }), github.rest({ ...read, path: "/last" }));
  await provider.clock.advance(second);
  replies.push(github.rest(cycle), github.rest({ ...cycle, path: "/second-cycle" }));
  await provider.clock.advance(second);
  expect(provider.asked()).toHaveLength(4);
  expect(confirm).not.toHaveBeenCalled();

  for (let left = 5; left <= 8; left += 1) {
    answers.shift()!();
    await provider.left(left);
  }
  for (const answer of answers) answer();
  await Promise.all(replies);
  expect(
    provider
      .asked()
      .slice(4)
      .map(({ path }) => path),
  ).toEqual([cycle.path, "/second-cycle", comment.path, "/last"]);
});

test("7. `git` takes no turn, and stops only when the whole credential is closed", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const basic = Buffer.from(`x-access-token:${tokenAt(1)}`).toString("base64");
  const ready = {
    kind: "ready",
    env: {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.https://github.com/.extraHeader",
      GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
    },
  };
  expect(await github.git()).toEqual(ready);

  provider.onAsked = () => json({}, 429, { "x-ratelimit-remaining": "0" });
  await github.rest(read);
  expect(await github.git()).toEqual(ready);
  provider.onAsked = () => json({}, 429, { "retry-after": "60" });
  await github.graphql(query);
  expect(await github.git()).toEqual(limited("10:01:05"));
  expect(github.limiter.usage().modules[0]!.calls[0]!.calls).toBe(2);
});

test("`git` stops when the credential closes while its token comes", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const { onToken } = provider;
  const flying = Promise.withResolvers<void>();
  provider.onToken = async (one) => {
    await flying.promise;
    return onToken(one);
  };
  const access = github.git();
  while (provider.sent.length < 2) await setImmediate();
  provider.onApp = () => json({}, 429);
  await github.self();
  flying.resolve();

  expect(await access).toEqual(limited("10:01:05"));
});

test("8. another key serves the next token, and another App starts over", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  await github.rest(read);
  const other = newKey();
  provider.keys.push(other);
  await writeFile(provider.keyPath, other.privateKey);
  await github.rest(read);
  expect(provider.asked()[1]!.authorization).toBe(`Bearer ${tokenAt(1)}`);

  await provider.clock.advance(55 * minute);
  await github.rest(read);
  const [header, claims, signature] = provider.sent.at(-2)!.authorization.slice(7).split(".");
  const content = Buffer.from(`${header}.${claims}`);
  const isSigned = verify(
    "RSA-SHA256",
    content,
    createPublicKey(other.publicKey),
    Buffer.from(signature!, "base64url"),
  );
  expect(isSigned).toBe(true);
  const now = Number(secondsOf("10:55:00"));
  expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({
    alg: "RS256",
    typ: "JWT",
  });
  expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toEqual({
    iat: now - 60,
    exp: now + 540,
    iss: "1",
  });

  provider.onAsked = () => json({}, 429, { "retry-after": "600" });
  await github.rest(read);
  provider.onAsked = () => json({});
  provider.account = { kind: "known", appId: 2, privateKeyPath: provider.keyPath };
  expect(await github.rest(read)).toMatchObject({ kind: "answered" });
  expect(provider.asked().at(-1)!.authorization).toBe(`Bearer ${tokenAt(3)}`);
  expect(github.limiter.usage().windows).toEqual([
    { credential: "github:1", bucket: null, until: today("11:05:00") },
  ]);

  expect(github.limiter.usage().credentials.map(({ appCalls }) => appCalls)).toEqual([3, 2]);

  const moved = `${provider.keyPath}.moved`;
  await rename(provider.keyPath, moved);
  provider.account = { ...provider.account, privateKeyPath: moved };
  await github.rest(read);
  expect(provider.asked().at(-1)!.authorization).toBe(`Bearer ${tokenAt(4)}`);
});

test("9. an App in two accounts serves none, until the team removes one", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  provider.installations = [{ id: 7 }, { id: 8 }];
  const refused = {
    kind: "not-done",
    reason: "no-account",
    detail: "O GitHub App 1 está instalado em 2 contas. Torne-o privado ou remova as outras.",
  };
  expect(await github.rest(read)).toEqual(refused);
  expect(await github.git()).toEqual(refused);
  expect(await github.permissions()).toEqual(refused);

  provider.installations = [{ id: 8 }];
  expect(await github.rest(read)).toMatchObject({ kind: "answered" });
  expect(provider.sent.at(-2)!.path).toBe("/app/installations/8/access_tokens");
});

test("11. a module that spends more than it said is only marked", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const ask = (data: unknown) => {
    provider.onAsked = () => json({ data }, 200, { "x-ratelimit-remaining": "4570" });
    return github.graphql({ ...query, purpose: "periodic" });
  };
  github.cycleEnded({
    startedAt: today("09:59:58"),
    endedAt: today("10:00:00"),
    hourlyCeiling: 400,
  });
  await ask({ rateLimit: { cost: 428 } });
  // Without a cost, 1.
  await ask({ rateLimit: null });
  await ask(null);

  expect(await ask({ rateLimit: { cost: 0 } })).toMatchObject({ kind: "answered" });
  expect(github.limiter.usage()).toEqual({
    modules: [
      {
        module: "steering",
        lastCycleMilliseconds: 2000,
        hourlyCeiling: 400,
        aboveCeiling: true,
        calls: [{ credential: "github:1", purpose: "periodic", calls: 4, units: 430 }],
      },
    ],
    credentials: [
      {
        credential: "github:1",
        buckets: [{ bucket: "graphql", remaining: 4570, readAt: today("10:00:00") }],
        appCalls: 2,
      },
    ],
    windows: [],
  });
});

test("12. a commit about a rate limit closes nothing", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const message = "fix: handle secondary rate limit";
  provider.onAsked = () => json({ message, errors: [{ type: "RATE_LIMITED", message }] });

  expect(await github.rest(read)).toMatchObject({ kind: "answered", status: 200 });
  expect(github.limiter.usage().windows).toEqual([]);
});

test("13. who aborts does not abort the token that another waits for", async () => {
  const provider = await startProvider();
  const { of } = await provider.open();
  const { onToken } = provider;
  const flying = Promise.withResolvers<void>();
  provider.onToken = (sent) => flying.promise.then(() => onToken(sent));
  const aborting = new AbortController();
  const steering = of("steering").rest({ ...read, signal: aborting.signal });
  const engineering = of("engineering").rest(read);
  while (provider.sent.length < 2) await setImmediate();

  await provider.clock.advance(second);
  aborting.abort();
  expect(await steering).toEqual({
    kind: "not-done",
    reason: "aborted",
    detail: "A Factory desistiu do envio antes de ele sair.",
  });
  flying.resolve();
  expect(await engineering).toMatchObject({ kind: "answered" });
  expect(provider.asked()).toHaveLength(1);
});

const inconclusive = (
  reason: string,
  status: number | null = null,
  retryAt: string | null = null,
) => ({
  kind: "inconclusive",
  sentAt: today("10:00:00"),
  reason,
  status,
  retryAt,
});
const large = 8 * 1024 * 1024;
const answered = (status: number, body: unknown) => ({
  kind: "answered",
  sentAt: today("10:00:00"),
  status,
  body,
  next: null,
  quota: null,
});

test.each<[string, () => Response | Promise<Response>, object]>([
  [
    "a limit wins over 401",
    () => json({ errors: [{ type: "RATE_LIMITED" }] }, 401),
    limited("10:01:05"),
  ],
  [
    "401",
    () => json({}, 401),
    {
      kind: "not-done",
      reason: "credential-refused",
      detail: "O GitHub recusou a chave do App 1. Troque `credentials/app.pem`.",
    },
  ],
  [
    "500, whatever the body",
    () => new Response("<html>", { status: 500 }),
    inconclusive("server-error", 500),
  ],
  [
    "503 that says when to come back, in seconds",
    () => json({}, 503, { "retry-after": "90" }),
    inconclusive("server-error", 503, today("10:01:30")),
  ],
  [
    "503 that says when to come back, as a date",
    () => json({}, 503, { "retry-after": "Thu, 24 Dec 2026 10:10:00 GMT" }),
    inconclusive("server-error", 503, today("10:10:00")),
  ],
  [
    "503 with an absurd wait",
    () => json({}, 503, { "retry-after": "9".repeat(20) }),
    inconclusive("server-error", 503, "2026-12-25T10:00:00.000Z"),
  ],
  [
    "503 with a date that does not exist",
    () => json({}, 503, { "retry-after": "Thu, 31 Feb 2026 10:10:00 GMT" }),
    inconclusive("server-error", 503),
  ],
  ["200 that is not JSON", () => new Response("<html>"), inconclusive("malformed", 200)],
  ["more than 8 MiB", () => new Response("1".repeat(large + 1)), inconclusive("too-large", 200)],
  ["8 MiB", () => new Response("1" + " ".repeat(large - 1)), answered(200, 1)],
  ...[
    "ENOTFOUND",
    "EAI_AGAIN",
    "ECONNREFUSED",
    "EHOSTUNREACH",
    "ENETUNREACH",
    "UND_ERR_CONNECT_TIMEOUT",
  ].map((code): [string, () => Promise<Response>, object] => [
    code,
    () => Promise.reject(failure(code)),
    {
      kind: "not-done",
      reason: "not-sent",
      detail: `Não foi possível conectar a api.github.com: ${code}. A Factory tenta de novo.`,
    },
  ]),
  ["a connection that falls", () => Promise.reject(failure("ECONNRESET")), inconclusive("network")],
  [
    "a connection that falls in the middle of the body",
    () => new Response(new ReadableStream({ start: (body) => body.error(new Error("fell")) })),
    inconclusive("network", 200),
  ],
  ["204, without a body", () => new Response(null, { status: 204 }), answered(204, null)],
  [
    "a refusal that is not JSON",
    () => new Response("<html>", { status: 404 }),
    answered(404, null),
  ],
  [
    "a refusal",
    () => json({ message: "Validation Failed" }, 422),
    answered(422, { message: "Validation Failed" }),
  ],
  ["a redirect, not followed", () => json({}, 301, { location: "/other" }), answered(301, {})],
])("classification: %s", async (_name, answer, reply) => {
  const provider = await startProvider();
  const github = await provider.open();
  provider.onAsked = answer;

  expect(await github.graphql(query)).toEqual(reply);
  expect(provider.asked()[0]!.init.redirect).toBe("manual");
  // What did not leave is not a call.
  const calls = github.limiter.usage().modules.flatMap((module) => module.calls);
  expect(calls).toHaveLength("reason" in reply && reply.reason === "not-sent" ? 0 : 1);
});

test("classification: 15 s after it left, with the connection closed", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  let body: ReadableStreamDefaultController | undefined;
  provider.onAsked = () => new Response(new ReadableStream({ start: (it) => void (body = it) }));
  const reply = github.rest(read);
  await provider.left(1);
  const { signal } = provider.asked()[0]!.init;
  while (body === undefined) await setImmediate();
  await provider.clock.advance(15 * second - 1);
  expect(signal!.aborted).toBe(false);
  await provider.clock.advance(1);

  expect(await reply).toEqual(inconclusive("timeout", 200));
  expect(signal!.aborted).toBe(true);
});

const spent = { "x-ratelimit-remaining": "0" };
const message = { message: "You have exceeded a Secondary Rate Limit" };
test.each<[string, "rest" | "graphql", () => Response, string | null, string]>([
  [
    "REST, 403 without quota",
    "rest",
    () => json({}, 403, { ...spent, "x-ratelimit-reset": secondsOf("10:20:00") }),
    "core",
    "10:20:00",
  ],
  [
    "REST, 429 without quota",
    "rest",
    () => json({}, 429, { ...spent, "x-ratelimit-reset": secondsOf("10:20:00") }),
    "core",
    "10:20:00",
  ],
  ["no reset", "rest", () => json({}, 403, spent), "core", "10:01:00"],
  [
    "a reset that passed",
    "rest",
    () => json({}, 403, { ...spent, "x-ratelimit-reset": secondsOf("09:59:00") }),
    "core",
    "10:01:00",
  ],
  [
    "GraphQL, RATE_LIMITED in a 200",
    "graphql",
    () =>
      json({ errors: [null, { type: "RATE_LIMITED" }] }, 200, {
        "x-ratelimit-reset": secondsOf("10:20:00"),
      }),
    "graphql",
    "10:20:00",
  ],
  [
    "retry-after in seconds",
    "rest",
    () =>
      json({}, 403, { ...spent, "retry-after": "30", "x-ratelimit-reset": secondsOf("10:20:00") }),
    null,
    "10:00:30",
  ],
  [
    "retry-after as a date",
    "rest",
    () => json({}, 429, { "retry-after": "Thu, 24 Dec 2026 10:10:00 GMT" }),
    null,
    "10:10:00",
  ],
  [
    "the message, without quota",
    "rest",
    () => json(message, 403, { ...spent, "x-ratelimit-reset": secondsOf("10:20:00") }),
    null,
    "10:20:00",
  ],
  [
    "the message, with quota",
    "rest",
    () =>
      json(message, 429, {
        "x-ratelimit-remaining": "9",
        "x-ratelimit-reset": secondsOf("10:20:00"),
      }),
    null,
    "10:01:00",
  ],
  ["429 and nothing else", "rest", () => json({}, 429), null, "10:01:00"],
  ["GraphQL, the message in a 200", "graphql", () => json(message), null, "10:01:00"],
  [
    "GraphQL, the message in an error of a 200",
    "graphql",
    () => json({ errors: [message] }),
    null,
    "10:01:00",
  ],
  ["less than 1 s", "rest", () => json({}, 429, { "retry-after": "0" }), null, "10:00:01"],
])("signal of a limit: %s", async (_name, kind, answer, bucket, until) => {
  const provider = await startProvider();
  const github = await provider.open();
  provider.onAsked = answer;

  expect(
    await (kind === "rest"
      ? github.rest(cycle)
      : github.graphql({ ...query, purpose: "periodic" })),
  ).toEqual(limited(until));
  expect(github.limiter.usage().windows).toEqual([
    { credential: "github:1", bucket, until: today(until) },
  ]);
});

test.each([
  ["a 403 with quota", 403, "9"],
  ["the 200 that spends the last of the quota", 200, "0"],
])("signal of a limit: %s closes nothing", async (_name, status, remaining) => {
  const provider = await startProvider();
  const github = await provider.open();
  const headers = { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": remaining };
  provider.onAsked = () => json({}, status, headers);
  const quota = { limit: 5000, remaining: Number(remaining) };

  expect(await github.rest(read)).toEqual({ ...answered(status, {}), quota });
  expect(github.limiter.usage().windows).toEqual([]);
});

test("the request that leaves, and the next page", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  provider.onAsked = () =>
    json([], 200, {
      link: '<https://api.github.com/repositories/1/issues?page=1>; rel="prev", <https://api.github.com/repositories/1/issues?page=3>; rel="next"',
    });
  expect(await github.rest(comment)).toMatchObject({ next: "/repositories/1/issues?page=3" });
  await github.graphql({ ...query, variables: { number: 1 } });

  const [rest, graphql] = provider.asked() as [Sent, Sent];
  expect(rest.init.headers).toMatchObject({ "x-github-api-version": "2026-03-10" });
  expect([rest.method, rest.path, rest.init.body, rest.from]).toEqual([
    "POST",
    comment.path,
    '{"body":"hello"}',
    { module: "steering", purpose: "effect" },
  ]);
  expect([graphql.method, graphql.path, graphql.init.body]).toEqual([
    "POST",
    "/graphql",
    '{"query":"query { rateLimit { cost } }","variables":{"number":1}}',
  ]);
});

test("a path that leads to another place, or to the search, is a defect", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  for (const path of [
    "https://example.com/",
    "//example.com/",
    "http://[",
    "/search/issues?q=a",
    "/a/../search/issues",
  ])
    await expect(github.rest({ ...read, path })).rejects.toThrow("not a path");
  expect(provider.sent).toEqual([]);
});

test("without `send`, it is `fetch`", async () => {
  const provider = await startProvider();
  const { limiter } = await provider.open();
  const fetch = vi.fn<typeof globalThis.fetch>(async () => json([]));
  vi.stubGlobal("fetch", fetch);
  try {
    const { clock, account } = provider;
    const github = createGitHub({ limiter, clock, account: async () => account }).of("steering");
    expect(await github.rest(read)).toMatchObject({ reason: "no-account" });
    expect(fetch).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

test("`confirm` is the last question: nothing happens between its answer and the request", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  await github.self();
  const order: string[] = [];
  let another: Promise<void> | undefined;
  provider.onAsked = () => {
    order.push("left");
    return json({});
  };
  const confirm = () => {
    order.push("asked");
    const answer = Promise.resolve(true);
    // It runs right after whoever waits for the answer.
    another = answer.then(() => queueMicrotask(() => order.push("another task")));
    return answer;
  };
  await github.rest({ ...comment, confirm });
  await another;

  expect(order).toEqual(["asked", "left", "another task"]);
});

test("without the consent of `confirm`, nothing leaves, and the turn goes on", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const withheld = {
    kind: "not-done",
    reason: "withheld",
    detail: "A Factory desistiu do envio antes de ele sair.",
  };
  for (let time = 1; time <= 4; time += 1) {
    expect(await github.rest({ ...comment, confirm: async () => false })).toEqual(withheld);
    const broken = { ...comment, confirm: () => Promise.reject(new Error("the database fell")) };
    await expect(github.rest(broken)).rejects.toThrow("the database fell");
  }
  expect(provider.asked()).toEqual([]);
  expect(github.limiter.usage().modules).toEqual([]);
  expect(await github.rest(comment)).toMatchObject({ kind: "answered" });
});

test("a window that opens while `confirm` answers still holds the effect", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const flying = Promise.withResolvers<Response>();
  provider.onAsked = () => flying.promise;
  const other = github.rest(read);
  await provider.left(1);
  const confirm = async () => {
    flying.resolve(json({}, 429));
    await other;
    return true;
  };

  expect(await github.rest({ ...comment, confirm })).toEqual(limited("10:01:05"));
  expect(provider.asked()).toHaveLength(1);
});

test("an aborted request: before it leaves, in the queue, and after it left", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const flying = Promise.withResolvers<Response>();
  provider.onAsked = ({ init }) => {
    init.signal!.addEventListener("abort", () => flying.reject(init.signal!.reason));
    return flying.promise;
  };
  const aborted = { kind: "not-done", reason: "aborted" };
  expect(await github.rest({ ...read, signal: AbortSignal.abort() })).toMatchObject(aborted);
  expect(provider.sent).toEqual([]);

  const pending: Promise<unknown>[] = [];
  const aborting = new AbortController();
  const { signal } = aborting;
  const replies = [1, 2, 3, 4, 5].map(() => github.rest({ ...read, signal }));
  await provider.left(4);
  await provider.clock.advance(second);
  aborting.abort();

  expect((await Promise.all(replies)).slice(0, 4)).toEqual(Array(4).fill(inconclusive("aborted")));
  expect(await replies[4]).toMatchObject(aborted);
  expect(provider.asked().map(({ init }) => init.signal!.aborted)).toEqual(Array(4).fill(true));

  // The four turns are free again, and the one that left the queue took none.
  provider.onAsked = () => new Promise(() => {});
  for (let time = 1; time <= 4; time += 1) pending.push(github.rest(read));
  await provider.left(8);
});

test("a signal that lives as long as the module keeps nothing of each request", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const { signal } = new AbortController();
  await Promise.all([1, 2, 3, 4, 5].map(() => github.rest({ ...read, signal })));

  expect(provider.asked()).toHaveLength(5);
  expect(getEventListeners(signal, "abort")).toEqual([]);
});

test("in its turn, a request sees the window and the account of now", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const flying = Promise.withResolvers<Response>();
  provider.onAsked = () => flying.promise;
  const first = [1, 2, 3, 4].map(() => github.rest(read));
  await provider.left(4);
  const queued = [github.rest(cycle), github.rest(comment)];
  const other = { ...provider.account, appId: 2 };
  await provider.clock.advance(second);
  provider.onAsked = () => json({});
  flying.resolve(json({}, 429));
  await Promise.all(first);
  expect(await Promise.all(queued)).toEqual([limited("10:01:01"), limited("10:01:06")]);

  const confirm = vi.fn<() => Promise<boolean>>(async () => true);
  await provider.clock.advance(2 * minute);
  const again = Promise.withResolvers<Response>();
  provider.onAsked = () => again.promise;
  const busy = [1, 2, 3, 4].map(() => github.rest(read));
  await provider.left(8);
  const effect = github.rest({ ...comment, confirm });
  await provider.clock.advance(second);
  provider.account = other as typeof provider.account;
  provider.onAsked = () => json({});
  again.resolve(json({}));
  await Promise.all(busy);
  expect(await effect).toMatchObject({ kind: "answered" });
  expect(confirm).toHaveBeenCalledOnce();
  expect(provider.asked().at(-1)!.authorization).toBe(`Bearer ${tokenAt(2)}`);
});

const unavailable = (cause: string) => ({
  kind: "not-done",
  reason: "token-unavailable",
  detail: `O GitHub não emitiu o token de acesso: ${cause}. A Factory tenta de novo.`,
});
const noAccount = (detail: string) => ({ kind: "not-done", reason: "no-account", detail });
const nowhere = noAccount(
  "O GitHub App 1 não está instalado em nenhuma conta. Instale-o na conta dona dos repositórios.",
);
const suspended = noAccount("A instalação do GitHub App 1 está suspensa. Reative-a no GitHub.");

test.each<[string, () => Response | Promise<Response>, object]>([
  [
    "did not leave",
    () => Promise.reject(failure("ENOTFOUND")),
    unavailable("Não foi possível conectar a api.github.com: ENOTFOUND"),
  ],
  ["502", () => json({}, 502), unavailable("o GitHub respondeu com o erro 502")],
  ["an answer without a token", () => json({}, 201), unavailable("a resposta não é a esperada")],
  [
    "a token with an end that is not an instant",
    () => json({ token: tokenAt(1), permissions: {}, expires_at: "soon" }, 201),
    unavailable("a resposta não é a esperada"),
  ],
  [
    "401",
    () => json({}, 401),
    {
      kind: "not-done",
      reason: "credential-refused",
      detail: "O GitHub recusou a chave do App 1. Troque `credentials/app.pem`.",
    },
  ],
  // Who asks for a token leaves at the end of the window; who waits for it, 5 s later.
  ["a limit", () => json({}, 429), limited("10:01:05")],
  ["404", () => json({}, 404), nowhere],
  ["403", () => json({}, 403), suspended],
])("without a token: %s", async (_name, onToken, reply) => {
  const provider = await startProvider();
  const github = await provider.open();
  provider.onToken = onToken;

  expect(await github.rest(read)).toEqual(reply);
  expect(provider.asked()).toEqual([]);
});

test("`periodic` comes back at the end of the window that held its token", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  provider.onToken = () => json({}, 429);

  expect(await github.rest(cycle)).toEqual(limited("10:01:00"));
  expect(await github.rest(read)).toEqual(limited("10:01:05"));
});

test("a token refused by the account looks for the installation again", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const { onToken } = provider;
  provider.onToken = () => json({}, 404);
  await github.rest(read);
  provider.onToken = onToken;
  provider.installations = [{ id: 9 }];

  expect(await github.rest(read)).toMatchObject({ kind: "answered" });
  expect(provider.sent.at(-2)!.path).toBe("/app/installations/9/access_tokens");
});

test.each([
  ["nowhere", [], nowhere],
  ["suspended", [{ id: 7, suspended_at: today("09:00:00") }], suspended],
  ["an answer that is not a list", {}, unavailable("a resposta não é a esperada")],
])("where the App is installed: %s", async (_name, installations, reply) => {
  const provider = await startProvider();
  const github = await provider.open();
  provider.installations = installations;

  expect(await github.rest(read)).toEqual(reply);
});

test("without an account, it says why, and asks nothing", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  provider.account = { kind: "no-account", detail: "Falta o App." };

  expect(await github.rest(read)).toEqual(noAccount("Falta o App."));
  expect(await github.checkCredential()).toEqual({ kind: "inconclusive" });
  expect(provider.sent).toEqual([]);
});

test("a key that cannot be read", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const missing = (problem: string) => ({
    kind: "not-done",
    reason: "credential-missing",
    detail: `A chave do GitHub App não pode ser lida: ${problem}. Corrija \`credentials/app.pem\`.`,
  });
  await writeFile(provider.keyPath, provider.keys[0]!.privateKey.slice(0, 200));
  expect(await github.rest(read)).toEqual(missing("error:1E08010C:DECODER routines::unsupported"));
  await chmod(provider.keyPath, 0o640);
  expect(await github.rest(read)).toEqual(missing("o arquivo está aberto a outros usuários"));
  await chmod(provider.keyPath, 0o000);
  expect(await github.rest(read)).toEqual(
    missing(`EACCES: permission denied, open '${provider.keyPath}'`),
  );
  await rm(provider.keyPath);
  expect(await github.rest(read)).toEqual(missing("o arquivo não existe"));
  expect(await github.checkCredential()).toEqual({ kind: "inconclusive" });
  expect(provider.sent).toEqual([]);
});

test("a refused token is not used again, and a newer one is", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const late = Promise.withResolvers<Response>();
  provider.onAsked = () => late.promise;
  const slow = github.rest(read);
  await provider.left(1);
  provider.onAsked = () => json({}, 401);
  await github.rest(read);
  provider.onAsked = () => json({});
  await github.rest(read);
  late.resolve(json({}, 401));
  expect(await slow).toMatchObject({ reason: "credential-refused" });
  await github.rest(read);

  expect(provider.asked().map(({ authorization }) => authorization.slice(-1))).toEqual([
    "1",
    "1",
    "2",
    "2",
  ]);
});

test("`permissions` changes a token issued more than 1 minute ago", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const known = { kind: "known", permissions: { issues: "write" } };
  expect(await github.permissions()).toEqual(known);
  await provider.clock.advance(minute);
  expect(await github.permissions()).toEqual(known);
  expect(provider.sent).toHaveLength(2);
  await provider.clock.advance(second);
  expect(await github.permissions()).toEqual(known);
  expect(provider.sent).toHaveLength(3);

  provider.onToken = () => json({}, 429);
  await provider.clock.advance(minute + second);
  expect(await github.permissions()).toEqual(limited("10:03:07"));
  await provider.clock.advance(minute);
  expect(await github.permissions()).toEqual(limited("10:03:07"));
  expect(provider.sent).toHaveLength(4);
});

test("`self` asks once for each account", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const known = { kind: "known", appId: 1, slug: "the-factory" };
  const { onApp } = provider;
  provider.onApp = () => json({}, 500);
  expect(await github.self()).toEqual(inconclusive("server-error", 500));
  provider.onApp = () => json([]);
  expect(await github.self()).toEqual(inconclusive("malformed", 200));
  provider.onApp = () => json({}, 404);
  expect(await github.self()).toEqual(inconclusive("malformed", 404));
  provider.onApp = onApp;
  expect(await github.self()).toEqual(known);
  expect(await github.self()).toEqual(known);
  expect(provider.sent).toHaveLength(4);

  provider.account = { kind: "known", appId: 2, privateKeyPath: provider.keyPath };
  expect(await github.self()).toEqual({ ...known, appId: 2 });
});

test("the account that changes while it asks as an App starts over", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const { account } = provider;
  provider.account = { kind: "known", appId: 2, privateKeyPath: provider.keyPath };
  // Each request asks for the account when it starts and in its turn.
  provider.nextAccounts = [account];
  expect(await github.self()).toMatchObject({ kind: "known", appId: 2 });
  provider.nextAccounts = [account];
  expect(await github.git()).toMatchObject({ kind: "ready" });
  // Now between where the App is installed and its token.
  provider.nextAccounts = [account, account];
  expect(await github.permissions()).toMatchObject({ kind: "known" });

  const claims = provider.sent.map(({ authorization }) => authorization.split(".")[1]!);
  const apps = claims.map(
    (claim) => (JSON.parse(Buffer.from(claim, "base64url").toString()) as { iss: string }).iss,
  );
  expect(apps).toEqual(["2", "2", "2", "1", "2", "2"]);
});

test("`checkCredential` reads the file now, and does not use the token", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  await github.rest(read);
  expect(await github.checkCredential()).toEqual({ kind: "accepted" });
  provider.onApp = () => json({}, 401);
  expect(await github.checkCredential()).toEqual({ kind: "refused" });
  provider.onApp = () => json({}, 404);
  expect(await github.checkCredential()).toEqual({ kind: "inconclusive" });
  provider.onApp = () => json({}, 503);
  expect(await github.checkCredential()).toEqual({ kind: "inconclusive" });
  provider.onApp = () => json({}, 429);
  expect(await github.checkCredential()).toEqual({ kind: "limited", retryAt: today("10:01:05") });
});

test("a credential that the error of `send` repeats goes nowhere", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  provider.onAsked = ({ authorization }) => Promise.reject(failure("ECONNRESET", authorization));

  expect(await github.rest(read)).toEqual(inconclusive("network"));
  provider.onToken = ({ authorization }) => Promise.reject(failure("ECONNREFUSED", authorization));
  await provider.clock.advance(55 * minute);
  expect(await github.rest(read)).toMatchObject({ reason: "token-unavailable" });
});

test("`confirm` that asks GitHub is a defect, and gives the turn back", async () => {
  const provider = await startProvider();
  const github = await provider.open();
  const confirm = async () => (await github.rest(read)).kind === "answered";
  const effects = [1, 2, 3, 4].map(() => github.rest({ ...comment, confirm }));
  for (const { status } of await Promise.allSettled(effects)) expect(status).toBe("rejected");
  expect(await github.rest(read)).toMatchObject({ kind: "answered" });
});
