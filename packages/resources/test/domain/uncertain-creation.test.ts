import { expect, test } from "vitest";
import {
  concludeCreation,
  register,
  type Resource,
  sendCreation,
} from "../../src/domain/resource.ts";
import { settleCreation } from "../../src/domain/uncertain-creation.ts";
import { readyImage } from "../image.ts";

const owner = { type: "work", unit: "W1" } as const;
const facts = {
  capacity: [
    { id: "s1", owner, provider: "main", state: "granted", since: "2026-12-28T09:00:00.000Z" },
  ],
  image: readyImage(),
} as const;
const request = { id: "r2", owner, slot: "s1", image: { image: "m1", preparation: 1 } };
const requested = register("S2", request, {
  ...facts,
  providers: [{ name: "main", capacity: 1 }],
  isWithheld: false,
  hasPrevious: false,
}).resource!;
const at = (time: string) => `2026-12-28T${time}.000Z`;
const creation = { at: at("09:00:00"), project: "prj_123", region: "us-east-1" };
const sent = sendCreation(requested, creation, facts).aggregate;
const both = ["use", "preservation"];

test("the first search is due 10 seconds after the creation left", () => {
  expect(sent).toEqual({
    ...requested,
    creation,
    looks: { since: at("09:00:00"), done: 1, nextAt: at("09:00:10") },
  });
});

test.each<{ answer: Parameters<typeof concludeCreation>[1]; becomes: Partial<Resource> }>([
  { answer: { kind: "created", instance: "i-7" }, becomes: { creation, instance: "i-7" } },
  {
    answer: { kind: "refused", cause: "limit" },
    becomes: {
      waiting: "provider-limit",
      blocked: { cause: "provider-limit", since: at("09:00:03") },
    },
  },
  { answer: { kind: "refused", cause: "failure" }, becomes: { outcome: "provider-failure" } },
  { answer: { kind: "refused", cause: "invalid" }, becomes: { outcome: "invalid-request" } },
])("the provider answers $answer: there is nothing to look for", ({ answer, becomes }) => {
  expect(concludeCreation(sent, answer, at("09:00:03"))).toEqual({ ...requested, ...becomes });
});

const search = { windowMinutes: 5, isSlotInForce: true };

test.each([
  { when: "before the end of the window", time: "09:00:10", isSlotInForce: true },
  { when: "at the end of the window", time: "09:05:00", isSlotInForce: true },
  { when: "hours later", time: "17:00:00", isSlotInForce: true },
  { when: "before the end, with the slot over", time: "09:00:10", isSlotInForce: false },
])("it is found $when: it is ended, without opening", ({ time, isSlotInForce }) => {
  const now = at(time);
  const found = { ...search, at: now, instance: "i-9", isSlotInForce };
  expect(settleCreation({ ...sent, waiting: "key-missing" }, found)).toEqual({
    ...sent,
    instance: "i-9",
    openProtections: [],
    looks: null,
    ending: {
      reason: isSlotInForce ? "recovered" : "slot-unusable",
      looks: { since: now, done: 0, nextAt: now },
      sendings: [],
    },
  });
});

test.each<{ time: string; nextAt: string | null }>([
  { time: "09:00:10", nextAt: "09:00:30" },
  { time: "09:00:30", nextAt: "09:01:00" },
  { time: "09:01:00", nextAt: "09:05:00" },
  { time: "09:04:59", nextAt: "09:05:00" },
  { time: "09:05:00", nextAt: null },
  { time: "17:00:00", nextAt: null },
])("it is not found at $time", ({ time, nextAt }) => {
  // The looks that are before it were made.
  let resource = sent;
  while (nextAt !== null && resource.looks!.nextAt < at(time)) {
    const before = resource.looks!.nextAt;
    resource = settleCreation(resource, { ...search, at: before, instance: null });
  }
  const settled = settleCreation(resource, { ...search, at: at(time), instance: null });
  expect(settled).toMatchObject({ instance: null, openProtections: both, ending: null });
  expect(settled.looks?.nextAt ?? null).toBe(nextAt && at(nextAt));
  expect(settled.outcome).toBe(nextAt === null ? "provider-failure" : null);
});

test("with another window, it is the one that counts", () => {
  const now = at("09:10:00");
  const notFound = { ...search, windowMinutes: 11, at: now, instance: null };
  const waiting = { ...sent, waiting: "other-account" } as const;
  expect(settleCreation(waiting, notFound)).toMatchObject({ waiting: null, outcome: null });
  expect(settleCreation(waiting, { ...notFound, windowMinutes: 10 })).toEqual({
    ...sent,
    looks: null,
    outcome: "provider-failure",
  });
});

test("after the window, with the slot over, the answer to the request does not change", () => {
  const now = at("09:05:00");
  const notFound = { ...search, at: now, instance: null, isSlotInForce: false };
  expect(settleCreation(sent, notFound).outcome).toBe("slot-unusable");
});

test("the clock went back: the whole window counts again", () => {
  const search1 = { ...search, at: at("08:00:00"), instance: null };
  const again = settleCreation({ ...sent, waiting: "key-missing" }, search1);
  const from = { ...creation, at: at("08:00:00") };
  expect(again).toMatchObject({ creation: from, waiting: null, outcome: null });
  const early = { ...search1, at: at("08:04:59") };
  expect(settleCreation(again, early).outcome).toBeNull();
  const late = { ...search1, at: at("08:05:00") };
  expect(settleCreation(again, late).outcome).toBe("provider-failure");
});

test.each<{ what: string; resource: Resource }>([
  { what: "nothing was sent", resource: requested },
  { what: "it was created", resource: { ...sent, instance: "i-7", looks: null } },
  { what: "it is over", resource: { ...sent, looks: null, outcome: "provider-failure" } },
])("a late search changes nothing: $what", ({ resource }) => {
  for (const instance of ["i-9", null]) {
    const late = { ...search, at: at("17:00:00"), instance };
    expect(settleCreation(resource, late)).toBe(resource);
  }
});
