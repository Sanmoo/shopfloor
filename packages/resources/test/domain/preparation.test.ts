import { expect, test } from "vitest";
import type { Image, Preparation } from "../../src/domain/image.ts";
import { isLate, obtain } from "../../src/domain/preparation.ts";
import { readyImage } from "../image.ts";

const sponsor = { owner: { type: "work", unit: "W1" }, slot: "s1" } as const;
const facts = {
  provider: "main",
  recipe: "recipe-1",
  account: { project: "prj_123", region: "us-east-1" },
  sponsor,
  isWithheld: false,
  hasPrevious: false,
  carried: null,
  looked: null,
};
const underWay = (change: Partial<Preparation> = {}) =>
  readyImage(3, { state: "under-way", step: "construct", snapshot: null, ...change });
const waits = (code: string) => ({ kind: "wait", reason: { code } });
const carried = { waiting: null };

test.each<{
  what: string;
  image: Image | undefined;
  change?: Partial<Parameters<typeof obtain>[1]>;
  answer: object;
  /** The number, and who carries it now. Without it nothing is recorded. */
  becomes?: [number: number, slot: string];
}>([
  { what: "none", image: undefined, answer: waits("constructing"), becomes: [1, "s1"] },
  { what: "ready", image: readyImage(3), answer: { kind: "read" } },
  {
    what: "ready, and its object is gone",
    image: readyImage(3),
    change: { looked: { number: 3, isThere: false } },
    answer: waits("constructing"),
    becomes: [4, "s1"],
  },
  {
    what: "ready, and the object of the one before is gone",
    image: readyImage(3),
    change: { looked: { number: 2, isThere: false } },
    answer: { kind: "read" },
  },
  {
    what: "ready, in another project",
    image: readyImage(3),
    change: { account: { project: "prj_456", region: "us-east-1" } },
    answer: waits("constructing"),
    becomes: [4, "s1"],
  },
  {
    what: "ready, in another region",
    image: readyImage(3),
    change: { account: { project: "prj_123", region: "eu-west-1" } },
    answer: waits("constructing"),
    becomes: [4, "s1"],
  },
  {
    what: "being constructed",
    image: underWay(),
    change: { carried },
    answer: waits("constructing"),
  },
  {
    what: "being verified",
    image: underWay({ step: "verify" }),
    change: { carried },
    answer: waits("verifying"),
  },
  {
    what: "held by its auxiliary",
    image: underWay({ waiting: "provider-silent" }),
    change: { carried: { waiting: "provider-limit" } },
    answer: waits("provider-limit"),
  },
  {
    what: "held by itself",
    image: underWay({ waiting: "key-missing" }),
    change: { carried },
    answer: waits("key-missing"),
  },
  {
    what: "stopped in the construction",
    image: underWay({ waiting: "key-missing" }),
    answer: waits("constructing"),
    becomes: [3, "s1"],
  },
  {
    what: "stopped in the verification",
    image: underWay({ step: "verify" }),
    answer: { kind: "read" },
  },
  {
    what: "stopped in the verification, and its object is there",
    image: underWay({ step: "verify" }),
    change: { looked: { number: 3, isThere: true } },
    answer: waits("verifying"),
    becomes: [3, "s1"],
  },
  {
    what: "stopped in the verification, and its object is gone",
    image: underWay({ step: "verify" }),
    change: { looked: { number: 3, isThere: false } },
    answer: waits("constructing"),
    becomes: [4, "s1"],
  },
  {
    what: "stopped in the verification, and the object of the one before is gone",
    image: underWay({ step: "verify" }),
    change: { looked: { number: 2, isThere: false } },
    answer: { kind: "read" },
  },
  {
    what: "none, with a stop and another sandbox",
    image: undefined,
    change: { isWithheld: true, hasPrevious: true },
    answer: waits("withheld"),
  },
  {
    what: "stopped, and the owner has another sandbox",
    image: underWay(),
    change: { hasPrevious: true },
    answer: waits("previous-not-ceased"),
  },
])("the preparation in force is $what", ({ image, change, answer, becomes }) => {
  const decided = obtain(image, { ...facts, ...change });
  expect(decided.answer).toMatchObject(answer);
  const preparation = decided.image?.preparation;
  expect(preparation && [preparation.number, preparation.sponsor.slot]).toEqual(becomes);
});

const at = (time: string) => `2026-12-28T${time}Z`;
test.each([
  { now: at("10:29:59.999"), late: false },
  { now: at("10:30:00.000"), late: true },
  { now: at("09:31:00.000"), late: false },
  // The clock went back: nobody knows how much passed.
  { now: at("09:30:00.000"), late: true },
])("30 minutes for a construction that began at 10:00:00: at $now, $late", ({ now, late }) => {
  expect(isLate(at("10:00:00.000"), now)).toBe(late);
});
