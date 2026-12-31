import { expect, test } from "vitest";
import { passLook } from "../../src/domain/ending.ts";
import {
  beginReading,
  closeCheck,
  isCheckDue,
  see,
  seeAlive,
  situationOf,
  vanish,
} from "../../src/domain/life.ts";
import { beginLooks, beginLooksLater } from "../../src/domain/looks.ts";
import type { Resource } from "../../src/domain/resource.ts";

const now = "2026-12-28T12:00:00.000Z";
const at = (time: string) => `2026-12-28T${time}.000Z`;
const operable: Resource = {
  id: "S9",
  request: {
    id: "r9",
    owner: { type: "work", unit: "W1" },
    slot: "s1",
    image: { image: "m1", preparation: 1 },
  },
  auxiliary: null,
  provider: "main",
  openProtections: ["use", "preservation"],
  episodes: { open: null, closed: [] },
  discards: [],
  creation: { at: at("11:00:00"), project: "prj_123", region: "us-east-1" },
  instance: "i-7",
  isUsed: true,
  contents: [],
  openingSince: at("11:00:03"),
  isReady: true,
  isOffered: true,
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
};
const looks = beginLooksLater(now);
const verifying: Resource = { ...operable, looks };
const ending: Resource = {
  ...operable,
  openProtections: [],
  ending: { reason: "slot-unusable", looks, sendings: [] },
};

test.each<{ what: string; resource: Resource; kind: string }>([
  { what: "it runs", resource: operable, kind: "alive" },
  { what: "somebody is finding out", resource: verifying, kind: "verifying" },
  {
    what: "the program inside did not answer yet",
    resource: { ...operable, isReady: false },
    kind: "verifying",
  },
  { what: "its end is under way", resource: ending, kind: "verifying" },
  { what: "it vanished", resource: vanish(operable, "absent"), kind: "ceased" },
  {
    what: "it was never created",
    resource: { ...operable, instance: null, isReady: false, outcome: "provider-failure" },
    kind: "ceased",
  },
])("the situation: $what", ({ resource, kind }) => {
  expect(situationOf(resource)).toEqual({ kind });
});

test("to begin to read does not begin again, and only reads what may run commands", () => {
  expect(beginReading(operable, beginLooks(now))).toEqual({
    ...operable,
    looks: { since: now, done: 0, nextAt: now },
  });
  for (const resource of [verifying, ending, { ...operable, isReady: false }]) {
    expect(beginReading(resource, beginLooks(at("13:00:00")))).toBe(resource);
  }
});

test("a machine that vanished keeps the protections, and one that runs has nothing to find out", () => {
  const waiting = { ...verifying, waiting: "key-missing" } as const;
  for (const cessation of ["ended", "absent"] as const) {
    expect(vanish(waiting, cessation)).toEqual({ ...operable, cessation, outcome: "vanished" });
  }
  expect(seeAlive(waiting)).toEqual({ ...operable, returns: 1 });
  expect(seeAlive(operable)).toBe(operable);
  expect(seeAlive(ending)).toBe(ending);
  expect(vanish(ending, "absent")).toBe(ending);
});

test("a look out of its turn does not take the place of the next one", () => {
  const next = (time: string) => passLook(verifying, "other-account", at(time));
  expect(next("12:00:05")).toEqual({ ...verifying, waiting: "other-account" });
  expect(next("12:00:10").looks).toEqual({ since: now, done: 2, nextAt: at("12:00:30") });
  expect(passLook(operable, null, now)).toBe(operable);
});

const asked = at("12:20:00");
const check = { check: asked };

test.each<{ what: string; resource: Resource; from: string | null }>([
  { what: "nobody asked", resource: { ...operable, check: null }, from: null },
  { what: "it runs", resource: { ...operable, ...check }, from: "12:00:00" },
  { what: "it is over", resource: { ...operable, ...check, outcome: "vanished" }, from: null },
  { what: "it did not open yet", resource: { ...operable, ...check, isReady: false }, from: null },
  {
    what: "nothing was sent",
    resource: { ...operable, ...check, creation: null, instance: null, isReady: false },
    from: null,
  },
  {
    what: "it was just sent, and may still be on its way",
    resource: { ...operable, ...check, instance: null, isReady: false, looks },
    from: null,
  },
  {
    what: "it was sent, and a look did not find it",
    resource: {
      ...operable,
      ...check,
      instance: null,
      isReady: false,
      looks: { ...looks, done: 2 },
    },
    from: "12:00:00",
  },
  // What was just born may not be visible, and to be absent would prove nothing.
  { what: "its end just began", resource: { ...ending, ...check }, from: "12:00:10" },
  {
    what: "its end was just sent again",
    resource: {
      ...ending,
      ...check,
      ending: {
        ...ending.ending!,
        looks: beginLooks(at("11:55:00")),
        sendings: [at("11:55:00"), now],
      },
    },
    from: "12:00:10",
  },
])("a reading that was asked for is due: $what", ({ resource, from }) => {
  for (const time of ["12:00:00", "12:00:09", "12:00:10", "12:20:00"]) {
    expect({ time, isDue: isCheckDue(resource, at(time)) }).toEqual({
      time,
      isDue: from !== null && time >= from,
    });
  }
});

test("only the reading that was asked for is made", () => {
  const resource = { ...operable, ...check };
  expect(closeCheck(resource, asked)).toEqual(operable);
  expect(closeCheck(resource, at("12:19:59"))).toBe(resource);
});

test("a reading out of turn changes what it proves, and no look that is marked", () => {
  const later = at("12:20:00");
  const waiting = { waiting: "key-missing" } as const;
  for (const resource of [ending, verifying, operable]) {
    const { looks: marked, ending: end } = resource;
    const kept = { looks: marked ?? beginLooksLater(later), ending: end };
    const own = resource === ending ? { looks: null, ending: end } : kept;
    expect(see({ ...resource, ...waiting }, "failed", later)).toEqual({ ...resource, ...own });
    // The file of the key was read, and the provider said nothing of what is in it.
    expect(see({ ...resource, ...waiting }, "provider-silent", later)).toEqual({
      ...resource,
      ...own,
    });
    expect(see({ ...resource, waiting: "key-refused" }, "provider-silent", later)).toEqual({
      ...resource,
      ...own,
      waiting: "key-refused",
    });
  }
  expect(see({ ...ending, ...waiting }, "alive", later)).toEqual(ending);
  expect(see({ ...verifying, ...waiting }, "alive", later)).toEqual({ ...operable, returns: 1 });
  expect(see({ ...operable, ...waiting }, "alive", later)).toEqual(operable);
});
