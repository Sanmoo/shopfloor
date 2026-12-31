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
  // As the bridge and Claude Code write them, when no window of the subscription is over.
  {
    text: "Claude quota exceeded — rate limit: API Error: Usage credits required for 1M context · turn on usage credits at https://claude.ai/settings/usage",
    category: "credits",
  },
  {
    text: "Claude quota exceeded — rate limit: API Error: Extra usage is required for long context requests.",
    category: "credits",
  },
  {
    text: "Claude quota exceeded — rate limit: You're out of usage credits. Switch to another model to continue.",
    category: "credits",
  },
  { text: "Fable 5 requires usage credits. /model to switch models.", category: "credits" },
  { text: "You're out of usage credits", category: "credits" },
  {
    text: "Claude quota exceeded — rate limit: API Error: Server is temporarily limiting requests",
    category: "quota",
  },
  // What is paid apart is over, and not a window of the subscription.
  {
    text: "Claude quota exceeded — rate limit (overage) — resets 6:25:16 PM: You're out of usage credits · resets Jan 12, 2027, 6:25pm (America/Sao_Paulo)",
    category: "credits",
  },
  {
    text: "Claude quota exceeded — rate limit (overage): You've hit your individual spend limit · ask your admin to raise it",
    category: "credits",
  },
  {
    text: "Claude quota exceeded — rate limit: You've hit your monthly spend limit. Switch to another model to continue.",
    category: "credits",
  },
  // And when a window is.
  {
    text: "Claude quota exceeded — rate limit (five_hour): You're out of usage credits",
    category: "quota",
  },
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

test.each([
  { what: "in another year", day: "Jan 3, 2027, 10am", resetsAt: "2027-01-03T13:00:00.000Z" },
  { what: "in this year", day: "Dec 31, 10am", resetsAt: "2026-12-31T13:00:00.000Z" },
  { what: "that has passed", day: "Dec 29, 10am", resetsAt: null },
])("the quota of the week comes back on the day it says, $what", ({ day, resetsAt }) => {
  const text = `Claude quota exceeded — rate limit (seven_day) — resets 10:00:00 AM: You've hit your weekly limit · resets ${day} (America/Sao_Paulo)`;
  expect(classify(text)).toEqual({ category: "quota", text, resetsAt });
});
