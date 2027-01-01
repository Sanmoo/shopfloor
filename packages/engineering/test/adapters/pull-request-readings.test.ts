import { readFileSync } from "node:fs";
import type { GitHub, Reply } from "@factory/shared/github";
import { expect, test, vi } from "vitest";
import { createPullRequestReadings } from "../../src/adapters/pull-request-readings.ts";

const sentAt = "2026-12-26T10:00:00.000Z";
const answered = (body: unknown, status = 200): Reply => ({
  kind: "answered",
  sentAt,
  status,
  body,
  next: null,
  quota: null,
});
const one = (number: number, state: string, mergedAt: string | null = null) => ({
  id: `PR_${number}`,
  number,
  url: `https://github.com/acme/shop/pull/${number}`,
  state,
  mergedAt,
  mergeCommit: mergedAt ? { oid: "3".repeat(40) } : null,
  baseRefName: "release/2.x",
  repository: { databaseId: 777, nameWithOwner: "acme/shop" },
});
const landing = { commit: "3".repeat(40), branch: "release/2.x", repository: "acme/shop" };
const seen = (number: number, state: string) =>
  [
    `PR_${number}`,
    { sentAt, state, url: one(number, "").url, landing: state === "merged" ? landing : null },
  ] as const;

/** The adapter over these answers, in order. The last one repeats. */
function readingsFor(...replies: readonly Reply[]) {
  const logged: object[] = [];
  const waiting = [...replies];
  const github = {
    graphql: vi.fn<GitHub["graphql"]>(async () =>
      waiting.length > 1 ? waiting.shift()! : waiting[0]!,
    ),
    permissions: vi.fn<GitHub["permissions"]>(async () => ({ kind: "known", permissions: {} })),
    cycleEnded: vi.fn<GitHub["cycleEnded"]>(),
  };
  const readings = createPullRequestReadings({ github, log: (entry) => void logged.push(entry) });
  const { signal } = new AbortController();
  return {
    github,
    logged,
    read: (...nodes: string[]) => readings.read(nodes, signal, "periodic"),
    readings,
  };
}

test("what GitHub answered about one that it does not find, in the query that it measured", async () => {
  const path = new URL("../samples/0.1/graphql-missing-item.json", import.meta.url);
  const { request, status, body } = JSON.parse(readFileSync(path, "utf8"));
  const { read, github, logged } = readingsFor(answered(body, status));
  const { query, variables } = request.body as { query: string; variables: { p0: string } };
  expect(await read(variables.p0)).toEqual({ kind: "read", found: new Map() });
  expect(github.graphql.mock.calls[0]![0]).toMatchObject({ purpose: "periodic", query, variables });
  expect(logged).toMatchObject([
    { code: "pull-requests-not-read", problems: [{ node: variables.p0, errors: body.errors }] },
  ]);
});

const date = "2026-12-26T09:00:00Z";
test.for<[what: string, came: unknown, errors?: object[]]>([
  ["nothing", undefined],
  ["null, without an error", null],
  ["something that is not a pull request", {}],
  ["another state", one(2, "DRAFT")],
  ["no address", { ...one(2, "OPEN"), url: "" }],
  ["one merged into no branch", { ...one(2, "MERGED", date), baseRefName: "" }],
  ["one of no repository", { ...one(2, "MERGED", date), repository: null }],
  ["a merge with half a commit", { ...one(2, "MERGED", date), mergeCommit: { oid: "333" } }],
  ["a closed one that was merged", one(2, "CLOSED", date)],
  ["an open one that was merged", one(2, "OPEN", date)],
  [
    "an error in one of its fields",
    one(2, "CLOSED"),
    [{ type: "FORBIDDEN", message: "x", path: ["p1", "mergeCommit", "oid"] }],
  ],
])("in the place of one comes %s: nobody knows of it, and the others count", async (given) => {
  const [, p1, errors] = given;
  const data = { p0: one(1, "OPEN"), p1, p2: one(3, "MERGED", date), p3: one(4, "CLOSED") };
  const { read, logged } = readingsFor(answered({ data, ...(errors && { errors }) }));
  const found = new Map([seen(1, "open"), seen(3, "merged"), seen(4, "closed")]);
  expect(await read("PR_1", "PR_2", "PR_3", "PR_4")).toEqual({ kind: "read", found });
  expect(logged).toMatchObject([{ problems: [{ node: "PR_2" }] }]);
});

test("GitHub does not say which commit brought one: it was merged all the same", async () => {
  const merged = { ...one(1, "MERGED", date), mergeCommit: null };
  const { read, logged } = readingsFor(answered({ data: { p0: merged } }));
  const [node, sighting] = seen(1, "merged");
  const found = new Map([[node, { ...sighting, landing: null }]]);
  expect(await read("PR_1")).toEqual({ kind: "read", found });
  expect(logged).toEqual([]);
});

const data = { p0: one(1, "OPEN") };
const unsent = { kind: "not-done", reason: "not-sent", detail: "sem rede" } as const;
const retryAt = "2026-12-26T10:20:00.000Z";
const late = { kind: "inconclusive", sentAt, reason: "timeout", status: null } as const;
test.for<[what: string, Reply, answer: object, logged?: number]>([
  ["a refusal", answered({ message: "x" }, 403), { kind: "failed", notBefore: null }],
  ["nothing", answered(null), { kind: "failed", notBefore: null }],
  [
    "an error of nobody knows what",
    answered({ data, errors: [{ message: "x" }] }),
    { kind: "failed", notBefore: null },
  ],
  ["no answer in time", { ...late, retryAt: null }, { kind: "failed", notBefore: null }],
  ["that it asks for time", { ...late, retryAt }, { kind: "failed", notBefore: retryAt }],
  ["that nothing left", unsent, { kind: "not-done", notBefore: null }],
  [
    "that the limit of use is over",
    { kind: "not-done", reason: "limited", retryAt },
    { kind: "limited", until: retryAt },
    0,
  ],
])("GitHub answers %s: nobody knows of any", async ([, reply, answer, lines = 1]) => {
  const { read, logged } = readingsFor(reply);
  expect(await read("PR_1")).toEqual(answer);
  expect(logged).toHaveLength(lines);
});

test("one that did not come: the next reading asks first for the access of now, and who reads the log sees it once", async () => {
  const missing = answered({ data: { p0: null } });
  const { read, github, logged } = readingsFor(
    answered({ message: "x" }, 403),
    missing,
    missing,
    answered({ data }),
  );
  const asked: number[] = [];
  for (let times = 0; times < 5; times += 1) {
    await read("PR_1");
    asked.push(github.permissions.mock.calls.length);
  }
  expect(asked).toEqual([0, 1, 2, 3, 3]);
  expect(logged).toMatchObject([{ status: 403 }, { problems: [{ node: "PR_1" }] }]);
});

test("an error about the eleventh says nothing of the second", async () => {
  const nodes = Array.from({ length: 11 }, (_, index) => `PR_${index}`);
  const came = Object.fromEntries(nodes.map((_, index) => [`p${index}`, one(index, "OPEN")]));
  const errors = [{ message: "x", path: ["p10", "mergeCommit"] }];
  const { read } = readingsFor(answered({ data: came, errors }));
  const found = new Map(nodes.slice(0, 10).map((_, index) => seen(index, "open")));
  expect(await read(...nodes)).toEqual({ kind: "read", found });
});

test("a stop does not wait for the access of now", async () => {
  const { readings, github, read } = readingsFor(answered({ data: { p0: null } }));
  await read("PR_1");
  github.permissions.mockReturnValue(new Promise(() => {}));
  const stopping = new AbortController();
  const reading = readings.read(["PR_1"], stopping.signal, "periodic");
  stopping.abort();
  await reading;
  expect(github.graphql).toHaveBeenCalledTimes(2);
});

test("a stop is not a problem to tell", async () => {
  const { readings, logged } = readingsFor({ ...late, reason: "aborted", retryAt: null });
  expect(await readings.read(["PR_1"], AbortSignal.abort(), "on-demand")).toMatchObject({
    kind: "failed",
  });
  expect(logged).toEqual([]);
});
