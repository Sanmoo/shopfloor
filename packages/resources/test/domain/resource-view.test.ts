import { expect, test } from "vitest";
import type { ReasonCode } from "../../src/api/types.ts";
import { beginLooks } from "../../src/domain/looks.ts";
import { born, type Resource } from "../../src/domain/resource.ts";
import { viewOf } from "../../src/domain/resource-view.ts";

const now = "2026-12-28T10:00:00.000Z";
const request = {
  id: "r1",
  owner: { type: "work", unit: "W1" },
  slot: "s1",
  image: { image: "m1", preparation: 1 },
} as const;
const requested = born("S1", request, "main", null);
const creation = { at: now, project: "prj_123", region: "us-east-1" };
const uncertain: Resource = { ...requested, creation };
const opening: Resource = { ...uncertain, instance: "i-7" };
const ready: Resource = { ...opening, isReady: true, isOffered: true, isUsed: true };
const ending: Resource = {
  ...ready,
  openProtections: [],
  ending: { reason: "vanished", looks: beginLooks(now), sendings: [] },
};
const ofImage = { ...born("S2", { ...request, id: null }, "main", "construct"), creation };
const keyMissing = { waiting: "key-missing" } as const;

test.each<{ what: string; resource: Resource; waiting: readonly ReasonCode[] }>([
  { what: "asked for", resource: requested, waiting: ["creating"] },
  {
    what: "asked for, without a key",
    resource: { ...requested, ...keyMissing },
    waiting: ["key-missing"],
  },
  { what: "sent", resource: uncertain, waiting: ["creation-uncertain"] },
  {
    what: "sent, without a key to look for it",
    resource: { ...uncertain, ...keyMissing },
    waiting: ["creation-uncertain", "key-missing"],
  },
  { what: "opening", resource: opening, waiting: ["creating"] },
  { what: "in use", resource: ready, waiting: ["use-open", "preservation-open"] },
  {
    what: "in use, and the key to read it is gone",
    resource: { ...ready, ...keyMissing },
    waiting: ["use-open", "preservation-open", "key-missing"],
  },
  {
    what: "ending, without a key",
    resource: { ...ending, ...keyMissing },
    waiting: ["cessation-unconfirmed", "key-missing"],
  },
  {
    what: "gone, and its progress is still to be settled",
    resource: {
      ...ready,
      openProtections: ["preservation"],
      cessation: "absent",
      outcome: "vanished",
    },
    waiting: ["preservation-open"],
  },
  {
    what: "never created",
    resource: { ...requested, ...keyMissing, outcome: "slot-unusable" },
    waiting: [],
  },
  // Nobody works there: its protections are of the Factory.
  {
    what: "auxiliary, that constructs",
    resource: { ...ofImage, instance: "i-8", isReady: true },
    waiting: ["constructing"],
  },
  {
    what: "auxiliary, that verifies, without a key",
    resource: { ...ofImage, auxiliary: "verify", instance: "i-8", ...keyMissing },
    waiting: ["verifying", "key-missing"],
  },
])("what a sandbox misses: $what", ({ resource, waiting }) => {
  expect(viewOf(resource).waiting.map(({ code }) => code)).toEqual(waiting);
});
