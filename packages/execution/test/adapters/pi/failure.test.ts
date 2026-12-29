import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { classifyFailure } from "../../../src/adapters/pi/failure.ts";

const now = Temporal.Instant.from("2026-12-29T13:30:00Z");
// It is 10:30 in this zone, three hours behind UTC.
beforeEach(() => void vi.stubEnv("TZ", "America/Sao_Paulo"));
afterEach(() => void vi.unstubAllEnvs());

const classify = (errorMessage?: string, at = now) =>
  classifyFailure(
    fauxAssistantMessage([], {
      stopReason: "error",
      ...(errorMessage === undefined ? {} : { errorMessage }),
    }),
    at,
  );

test.each([
  { text: "prompt is too long: 213462 tokens > 200000 maximum", category: "request" },
  { text: "Claude quota exceeded — rate limit (five_hour): no more", category: "quota" },
  { text: "You're out of extra usage", category: "credits" },
  { text: "API Error: 400 bad", category: "request" },
  { text: "API Error: 413 bad", category: "request" },
  { text: "API Error: 422 bad", category: "request" },
  { text: "API Error: 529 Overloaded", category: "transient" },
  { text: "API Error: 401 Invalid authentication credentials", category: "unknown" },
  { text: "The proxy said: Claude quota exceeded", category: "unknown" },
  { text: "The proxy said: API Error: 400 bad", category: "unknown" },
  // Each of these matches two lines of the table, one next to the other.
  { text: "Claude quota exceeded: prompt is too long", category: "request" },
  { text: "Claude quota exceeded: You're out of extra usage", category: "quota" },
  { text: "API Error: 400 You're out of extra usage", category: "credits" },
  { text: "API Error: 400 timeout", category: "request" },
])("$text: $category", ({ text, category }) => {
  expect(classify(text)).toEqual({ category, text, resetsAt: null });
});

test("carries up to 500 characters", () => {
  expect(classify("x".repeat(501)).text).toBe("x".repeat(500));
});

test("an error without a text is unknown", () => {
  expect(classify()).toEqual({ category: "unknown", text: "", resetsAt: null });
});

test("only a quota has the hour when it comes back", () => {
  expect(classify("API Error: 529 — resets 4:00:00 PM: Overloaded")).toMatchObject({
    category: "transient",
    resetsAt: null,
  });
});

test.each([
  { what: "later today", hour: "4:00:05 PM", resetsAt: "2026-12-29T19:00:05.000Z" },
  { what: "at noon", hour: "12:00:00 PM", resetsAt: "2026-12-29T15:00:00.000Z" },
  { what: "at midnight", hour: "12:00:00 AM", resetsAt: "2026-12-30T03:00:00.000Z" },
  { what: "tomorrow", hour: "9:30:00 AM", resetsAt: "2026-12-30T12:30:00.000Z" },
  { what: "less than 1 hour ago", hour: "9:30:01 AM", resetsAt: null },
  { what: "now", hour: "10:30:00 AM", resetsAt: null },
  { what: "in another form", hour: "16:00:00", resetsAt: null },
])("the quota comes back $what", ({ hour, resetsAt }) => {
  const text = `Claude quota exceeded — rate limit (five_hour) — resets ${hour}: no more`;
  expect(classify(text)).toEqual({ category: "quota", text, resetsAt });
});

test("less than 1 hour ago may be yesterday", () => {
  const justAfterMidnight = Temporal.Instant.from("2026-12-30T03:10:00Z");
  const text = "Claude quota exceeded — rate limit — resets 11:30:00 PM: no more";
  expect(classify(text, justAfterMidnight).resetsAt).toBeNull();
});
