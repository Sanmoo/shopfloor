import { expect, test } from "vitest";
import type { Allocation } from "../../src/domain/execution-capacity.ts";
import { giveUpOpening } from "../../src/domain/ending.ts";
import type { Image, Preparation } from "../../src/domain/image.ts";
import {
  answerTo,
  born,
  register,
  type Resource,
  type SandboxRequest,
  sendCreation,
} from "../../src/domain/resource.ts";
import { readyImage } from "../image.ts";

const owner = { type: "work", unit: "W1" } as const;
const other = { type: "work", unit: "W2" } as const;
const r1: SandboxRequest = {
  id: "r1",
  owner,
  slot: "s1",
  image: { image: "m1", preparation: 2 },
};
const granted: Allocation = {
  id: "s1",
  owner,
  provider: "a",
  state: "granted",
  since: "2026-12-28T09:00:00.000Z",
};
const ended: Allocation = { ...granted, state: "ended" };
const ending: Allocation = { ...granted, state: "ending" };
const image: Image = { ...readyImage(2), provider: "a" };
const facts = {
  capacity: [granted],
  providers: [
    { name: "b", capacity: 0 },
    { name: "a", capacity: 1 },
  ],
  isWithheld: false,
  hasPrevious: false,
  image,
};
const requested = register("S1", r1, facts).resource!;
const creation = { at: "2026-12-28T10:00:04.000Z", project: "prj_123", region: "us-east-1" };
const created: Resource = { ...requested, creation, instance: "i-7" };
const ready: Resource = { ...created, isReady: true };

const slotUnusable = { kind: "slot-unusable" };
const imageChanged = { kind: "image-changed" };
const waits = (code: string) => ({ kind: "wait", reason: { code } });

test("a request with nothing in the way: the resource, with both protections and nothing sent", () => {
  expect(register("S1", r1, facts)).toEqual({
    resource: {
      id: "S1",
      auxiliary: null,
      request: r1,
      provider: "a",
      openProtections: ["use", "preservation"],
      episodes: { open: null, closed: [] },
      discards: [],
      creation: null,
      instance: null,
      isUsed: false,
      contents: [],
      openingSince: null,
      isReady: false,
      isOffered: false,
      waiting: null,
      blocked: null,
      looks: null,
      returns: 0,
      check: null,
      ending: null,
      cessation: null,
      isCleaned: false,
      outcome: null,
      told: { execution: null, engineering: null },
    },
    answer: { kind: "wait", reason: { code: "creating", text: "A Sandbox está sendo criada." } },
  });
});

const noSlot = { capacity: [] };
const isWithheld = { isWithheld: true };
const hasPrevious = { hasPrevious: true };
const noImage = { image: undefined };

test.each<{ what: string; change: Partial<Parameters<typeof register>[2]>; answer: object }>([
  { what: "an unknown slot", change: noSlot, answer: slotUnusable },
  { what: "a slot that ended", change: { capacity: [ended] }, answer: slotUnusable },
  { what: "a slot that is ending", change: { capacity: [ending] }, answer: slotUnusable },
  {
    what: "a slot of another owner",
    change: { capacity: [{ ...granted, owner: other }] },
    answer: slotUnusable,
  },
  {
    what: "a provider that is not configured",
    change: { providers: [{ name: "b", capacity: 1 }] },
    answer: slotUnusable,
  },
  {
    what: "a provider with capacity zero",
    change: { providers: [{ name: "a", capacity: 0 }] },
    answer: slotUnusable,
  },
  { what: "a stop", change: isWithheld, answer: waits("withheld") },
  {
    what: "another sandbox of the owner",
    change: hasPrevious,
    answer: waits("previous-not-ceased"),
  },
  { what: "an unknown image", change: noImage, answer: imageChanged },
  {
    what: "a preparation that is not the one in force",
    change: { image: { ...image, preparation: readyImage(3).preparation } },
    answer: imageChanged,
  },
  {
    what: "a preparation that is not ready",
    change: { image: { ...image, preparation: readyImage(2, { state: "under-way" }).preparation } },
    answer: imageChanged,
  },
  {
    what: "an image of another provider",
    change: { image: { ...image, provider: "b" } },
    answer: imageChanged,
  },
  { what: "no slot, in a stop", change: { ...noSlot, ...isWithheld }, answer: slotUnusable },
  {
    what: "a stop, with another sandbox",
    change: { ...isWithheld, ...hasPrevious },
    answer: waits("withheld"),
  },
  {
    what: "another sandbox, and no image",
    change: { ...hasPrevious, ...noImage },
    answer: waits("previous-not-ceased"),
  },
])("a request that records nothing: $what", ({ change, answer }) => {
  const decided = register("S1", r1, { ...facts, ...change });
  expect(decided).toMatchObject({ answer });
  expect(decided.resource).toBeUndefined();
});

test.each<{ what: string; resource: Resource; slot?: Allocation; answer: object }>([
  { what: "nothing sent", resource: requested, answer: waits("creating") },
  {
    what: "nothing sent, with a reason",
    resource: { ...requested, waiting: "key-missing" },
    answer: {
      kind: "wait",
      reason: {
        code: "key-missing",
        text: "O arquivo da chave do Provedor a falta ou não é privado.",
      },
    },
  },
  { what: "no answer yet", resource: { ...requested, creation }, answer: waits("creating") },
  { what: "created", resource: created, answer: waits("creating") },
  { what: "ready", resource: ready, answer: { kind: "ready", resource: "S1" } },
  {
    what: "ready, and offered before",
    resource: { ...ready, isOffered: true },
    answer: { kind: "ready", resource: "S1" },
  },
  ...[requested, { ...requested, creation }, created, ready].map((resource, step) => ({
    what: `the slot ended at the step ${step}`,
    resource,
    slot: ending,
    answer: slotUnusable,
  })),
  {
    what: "it did not open, and still runs",
    resource: giveUpOpening({ ...created, openingSince: creation.at }, "2026-12-28T10:03:04.000Z"),
    answer: waits("creating"),
  },
  {
    what: "it did not open, and ended",
    resource: { ...created, outcome: "not-operable" },
    answer: {
      kind: "failed",
      reason: { code: "not-operable", text: "A Sandbox nasceu e não respondeu no prazo." },
    },
  },
  {
    what: "it was found, and ended",
    resource: { ...created, outcome: "recovered" },
    answer: {
      kind: "failed",
      reason: {
        code: "recovered",
        text: "A criação ficou sem resposta. A Sandbox foi encontrada e encerrada.",
      },
    },
  },
  {
    what: "it vanished",
    resource: { ...ready, isOffered: true, outcome: "vanished" },
    answer: {
      kind: "failed",
      reason: { code: "vanished", text: "A Sandbox não existe mais." },
    },
  },
  {
    what: "it ended because of the slot",
    resource: { ...requested, outcome: "slot-unusable" },
    answer: slotUnusable,
  },
  {
    what: "it ended because of the image",
    resource: { ...requested, outcome: "image-changed" },
    answer: imageChanged,
  },
  {
    what: "the provider failed",
    resource: { ...requested, outcome: "provider-failure" },
    answer: { kind: "failed", reason: { code: "provider-failure" } },
  },
  {
    what: "the provider failed, and then the slot ended",
    resource: { ...requested, outcome: "provider-failure" },
    slot: ended,
    answer: { kind: "failed" },
  },
  {
    what: "the provider rejected it",
    resource: { ...requested, outcome: "invalid-request" },
    answer: { kind: "rejected", reason: { code: "invalid-request" } },
  },
])("the same request again: $what", ({ resource, slot = granted, answer }) => {
  expect(answerTo(resource, r1, [slot])).toMatchObject(answer);
});

test.each<{ what: string; change: Partial<SandboxRequest> }>([
  { what: "owner", change: { owner: other } },
  { what: "slot", change: { slot: "s2" } },
  { what: "image", change: { image: { image: "m2", preparation: 2 } } },
  { what: "preparation", change: { image: { image: "m1", preparation: 3 } } },
])("the same identity with another $what, also when it is over", ({ change }) => {
  for (const resource of [ready, { ...requested, outcome: "image-changed" } as const]) {
    expect(answerTo(resource, { ...r1, ...change }, [granted])).toEqual({ kind: "conflict" });
  }
});

test.each<{ what: string; current: Resource }>([
  { what: "one without an answer", current: { ...requested, creation } },
  { what: "one that was created", current: created },
  { what: "one that is over", current: { ...requested, outcome: "provider-failure" } },
])("no creation is sent again: $what", ({ current }) => {
  const last = { ...creation, at: "2026-12-28T11:00:00.000Z" };
  expect(sendCreation(current, last, facts)).toEqual({
    aggregate: current,
    answer: { kind: "not-sent" },
  });
});

test.each<{ what: string; change: Partial<Preparation>; from: object | null }>([
  { what: "constructs", change: { auxiliary: "A1" }, from: { from: "construction" } },
  {
    what: "verifies",
    change: { auxiliary: "A1", snapshot: "snap-2" },
    from: { from: { snapshot: "snap-2" } },
  },
  { what: "was left behind by its preparation", change: { auxiliary: "A2" }, from: null },
])("an auxiliary one that $what", ({ change, from }) => {
  const auxiliary = born("A1", { ...r1, id: null }, "a", "construct");
  const image = {
    ...readyImage(2, { snapshot: null, state: "under-way", ...change }),
    provider: "a",
  };
  const { aggregate, answer } = sendCreation(auxiliary, creation, { capacity: [granted], image });
  expect(answer).toEqual(from ? { kind: "sent", ...from } : { kind: "not-sent" });
  expect(aggregate.outcome).toBe(from ? null : "image-changed");
});
