import type { GitHub, Reply } from "@factory/shared/github";
import { expect, test, vi } from "vitest";
import { createTargets } from "../../src/adapters/targets.ts";

const answered = (body: unknown, status = 200): Reply => ({
  kind: "answered",
  sentAt: "2026-12-26T10:00:00.000Z",
  status,
  body,
  next: null,
  quota: null,
});
const shop = { databaseId: 777, id: "R_777", nameWithOwner: "acme/shop", ref: { id: "REF_1" } };
const withError = (error: object, found: unknown = null) =>
  answered({ data: { found }, errors: [{ message: "x", ...error }] });

const unexpected = [
  { code: "unexpected-answer", repository: "acme/shop", error: expect.any(Error) },
];
const replies: { what: string; reply: Reply; kind: string; logged?: object[] }[] = [
  {
    what: "a repository that it does not find",
    reply: withError({ type: "NOT_FOUND" }),
    kind: "no-access",
  },
  {
    what: "a branch that the App may not read",
    reply: withError({ type: "FORBIDDEN" }, { ...shop, ref: null }),
    kind: "no-access",
  },
  {
    what: "that its window is closed",
    reply: { kind: "not-done", reason: "limited", retryAt: "2026-12-26T10:20:00.000Z" },
    kind: "inconclusive",
  },
  { what: "a refusal of everything", reply: answered({ message: "x" }, 403), kind: "no-access" },
  {
    what: "a branch missing because of an error of GitHub",
    reply: withError({ type: null }, { ...shop, ref: null }),
    kind: "inconclusive",
  },
  {
    what: "something that is not a repository",
    reply: answered({ data: { found: {} } }),
    kind: "inconclusive",
    logged: unexpected,
  },
  {
    what: "a name that would lead to another address",
    reply: answered({ data: { found: { ...shop, nameWithOwner: "acme/shop/../../evil" } } }),
    kind: "inconclusive",
    logged: unexpected,
  },
];
test.for(replies)("GitHub answers $what", async ({ reply, kind, logged = [] }) => {
  const log = vi.fn<(entry: object) => void>();
  const github = {
    graphql: async () => reply,
    permissions: vi.fn<GitHub["permissions"]>(),
  };

  const target = { repository: "acme/shop", node: null, branch: "main" };
  expect(await createTargets({ github, log }).find(target)).toEqual({ kind });

  expect(log.mock.calls.flat()).toEqual(logged);
});
