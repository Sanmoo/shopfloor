import { expect, test } from "vitest";
import { type Blocked, blockedAfter, type Cause, wait } from "../../src/domain/blocked.ts";
import type { Waiting } from "../../src/domain/reason.ts";

const since = "2026-12-28T14:00:00.000Z";
const now = "2026-12-28T14:01:00.000Z";
const causes: readonly Cause[] = [
  "provider-limit",
  "key-missing",
  "other-account",
  "key-refused",
  "provider-silent",
];

test("the same cause goes on since it was first met, and another one is another", () => {
  for (const cause of causes.filter((one) => one !== "provider-silent")) {
    expect(blockedAfter(null, cause, now)).toEqual({ cause, since: now });
    for (const before of causes) {
      const expected = { cause, since: before === cause ? since : now };
      expect(blockedAfter({ cause: before, since }, cause, now)).toEqual(expected);
    }
  }
});

test.each<{
  waiting: Waiting | null;
  what: string;
  stays: readonly Cause[];
  otherwise: Blocked | null;
}>([
  {
    waiting: "provider-silent",
    what: "the file of the key is there, and nothing else is known",
    stays: ["provider-limit", "other-account", "key-refused", "provider-silent"],
    otherwise: { cause: "provider-silent", since: now },
  },
  { waiting: "withheld", what: "the key served", stays: ["provider-limit"], otherwise: null },
  { waiting: null, what: "it is being tried again", stays: ["provider-limit"], otherwise: null },
])("$waiting: $what", ({ waiting, stays, otherwise }) => {
  expect(blockedAfter(null, waiting, now)).toEqual(otherwise);
  for (const cause of causes) {
    const blocked = { cause, since };
    expect(blockedAfter(blocked, waiting, now)).toEqual(
      stays.includes(cause) ? blocked : otherwise,
    );
  }
});

test("nothing changes while it waits for the same", () => {
  const free: { waiting: Waiting | null; blocked: Blocked | null } = {
    waiting: null,
    blocked: null,
  };
  const held = wait(free, "key-missing", since);
  expect(held).toEqual({ waiting: "key-missing", blocked: { cause: "key-missing", since } });
  expect(wait(held, "key-missing", now)).toBe(held);
  expect(wait(held, null, now)).toEqual(free);
});
