import { expect, test } from "vitest";
import { sha256 } from "../../src/adapters/contents.ts";
import type { Profile } from "../../src/api/types.ts";
import { queueId } from "../../src/domain/model-queue.ts";

const profile: Profile = {
  name: "sonnet",
  harness: "pi",
  provider: "claude-bridge",
  model: "claude-sonnet-5-6",
  reasoning: "high",
  credential: "claude-login",
};
const other = { ...profile, model: "claude-opus-5-6" };
const idOf = (...queue: readonly Profile[]) => queueId(queue, sha256);

test("the identity of a queue is of its fields, in order, and never of the names", () => {
  const fields = ["harness", "provider", "model", "reasoning", "credential"] as const;
  const ids = fields.map((field) => idOf({ ...profile, [field]: "other" }));

  expect(new Set([idOf(profile), ...ids]).size).toBe(6);
  expect(idOf({ ...profile, name: "writer" })).toBe(idOf(profile));
  expect(idOf(profile, other)).not.toBe(idOf(other, profile));
  // Who runs an invocation keeps it: it may not change from one Release to another.
  const text = '[["pi","claude-bridge","claude-sonnet-5-6","high","claude-login"]]';
  expect(idOf(profile)).toBe(sha256(text));
});
