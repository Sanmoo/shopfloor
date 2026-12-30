import { expect, test } from "vitest";
import type { Owner } from "../../src/api/types.ts";
import {
  type Allocation,
  conclude,
  end,
  type ExecutionCapacity,
  grant,
} from "../../src/domain/execution-capacity.ts";

const [w1, w2, w3]: readonly Owner[] = ["W1", "W2", "W3"].map((unit) => ({ type: "work", unit }));
const now = "2026-12-28T10:00:00.000Z";
const before = "2026-12-28T09:00:00.000Z";
const s1 = { id: "s1", owner: w1! };
const inA: Allocation = { ...s1, provider: "a", state: "granted", since: before };
const ending: Allocation = { ...inA, state: "ending", since: before };
const over: Allocation = { ...inA, state: "ended" };
const neverGranted: Allocation = { ...over, provider: null };
const ofOther = (id: string, owner: Owner, provider: string): Allocation => ({
  id,
  owner,
  provider,
  state: "granted",
  since: before,
});
const s2inA = ofOther("s2", w2!, "a");
const s2endingInA: Allocation = { ...s2inA, state: "ending" };
const s3inB = ofOther("s3", w3!, "b");
const s3inGone = ofOther("s3", w3!, "gone");

type Providers = Readonly<Record<string, number>>;
const noSlot = {
  kind: "unavailable",
  reason: { code: "no-slot", text: "Todas as Vagas estão ocupadas." },
};

test.each<{ what: string; capacity: ExecutionCapacity; providers: Providers; in: string }>([
  { what: "the first of the order", capacity: [], providers: { b: 1, a: 1 }, in: "b" },
  { what: "after one with zero", capacity: [], providers: { a: 0, b: 1 }, in: "b" },
  { what: "after a full one", capacity: [s2inA], providers: { a: 1, b: 1 }, in: "b" },
  { what: "below its limit", capacity: [s2inA], providers: { a: 2, b: 1 }, in: "a" },
  {
    what: "below the sum, with one in a provider that is gone",
    capacity: [s3inGone],
    providers: { a: 2 },
    in: "a",
  },
])("a new identity gets a slot: $what", ({ capacity, providers, in: provider }) => {
  expect(grant(capacity, s1, providersOf(providers), now)).toEqual({
    allocation: { ...s1, provider, state: "granted", since: now },
    answer: { kind: "granted" },
  });
});

test.each<{ what: string; capacity: ExecutionCapacity; providers: Providers; answer?: object }>([
  { what: "no provider", capacity: [], providers: {} },
  { what: "only capacity zero", capacity: [], providers: { a: 0 } },
  { what: "every provider full", capacity: [s2inA, s3inB], providers: { a: 1, b: 1 } },
  { what: "the only slot, of one that is ending", capacity: [s2endingInA], providers: { a: 1 } },
  { what: "the sum reached, with room in one", capacity: [s2inA], providers: { a: 0, b: 1 } },
  { what: "more than the sum", capacity: [s2inA, s3inB], providers: { a: 1 } },
  {
    what: "another one of the owner",
    capacity: [{ ...inA, id: "s0" }],
    providers: { a: 2 },
    answer: { kind: "owner-active", id: "s0" },
  },
  {
    what: "another one of the owner, that is ending",
    capacity: [{ ...ending, id: "s0" }],
    providers: { a: 2 },
    answer: { kind: "owner-ending", id: "s0" },
  },
  { what: "in force", capacity: [inA], providers: {}, answer: { kind: "granted" } },
  { what: "ending", capacity: [ending], providers: { a: 2 }, answer: { kind: "ending" } },
  { what: "over", capacity: [over], providers: { a: 1 }, answer: { kind: "ended" } },
  {
    what: "ended before it was granted",
    capacity: [neverGranted],
    providers: { a: 1 },
    answer: { kind: "ended" },
  },
  {
    what: "in force, of another owner",
    capacity: [{ ...inA, owner: w2! }],
    providers: { a: 2 },
    answer: { kind: "conflict" },
  },
  {
    what: "ending, of another owner",
    capacity: [{ ...ending, owner: w2! }],
    providers: { a: 2 },
    answer: { kind: "conflict" },
  },
  {
    what: "over, of another owner",
    capacity: [{ ...over, owner: w2! }],
    providers: { a: 1 },
    answer: { kind: "conflict" },
  },
])("a request that records nothing: $what", ({ capacity, providers, answer = noSlot }) => {
  expect(grant(capacity, s1, providersOf(providers), now)).toEqual({ answer });
});

test.each<{ what: string; capacity: ExecutionCapacity; allocation?: Allocation; kind?: string }>([
  { what: "in force", capacity: [inA, s2inA], allocation: ending, kind: "ending" },
  { what: "ending", capacity: [ending], kind: "ending" },
  { what: "unknown", capacity: [s2inA], allocation: neverGranted },
  { what: "over", capacity: [over] },
  { what: "in force, of another owner", capacity: [{ ...inA, owner: w2! }], kind: "conflict" },
  { what: "ending, of another owner", capacity: [{ ...ending, owner: w2! }], kind: "conflict" },
  { what: "over, of another owner", capacity: [{ ...over, owner: w2! }], kind: "conflict" },
])("the end of an identity: $what", ({ capacity, allocation, kind = "ended" }) => {
  expect(end(capacity, s1, now)).toEqual({
    ...(allocation && { allocation: { ...allocation, since: now } }),
    answer: { kind },
  });
});

test.each<{ what: string; capacity: ExecutionCapacity; allocation?: Allocation }>([
  { what: "ending", capacity: [ending, s2endingInA], allocation: over },
  { what: "in force", capacity: [inA, s2endingInA] },
  { what: "over", capacity: [over] },
  { what: "unknown", capacity: [] },
])("nothing holds a slot any more: $what", ({ capacity, allocation }) => {
  expect(conclude(capacity, "s1", now)).toEqual({
    ...(allocation && { allocation: { ...allocation, since: now } }),
    answer: { kind: allocation ? "concluded" : "unchanged" },
  });
});

function providersOf(providers: Providers) {
  return Object.entries(providers).map(([name, capacity]) => ({ name, capacity }));
}
