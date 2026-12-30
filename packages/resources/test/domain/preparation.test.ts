import { expect, test } from "vitest";
import type { ContractItem } from "../../src/api/types.ts";
import type { FailureCode, Image, Preparation } from "../../src/domain/image.ts";
import { fail, judge, obtain, refuse, secondsSince, settle } from "../../src/domain/preparation.ts";
import { born, type Resource } from "../../src/domain/resource.ts";
import { readyImage } from "../image.ts";

const sponsor = { owner: { type: "work", unit: "W1" }, slot: "s1" } as const;
const facts = {
  id: "image-1",
  provider: "main",
  recipe: "recipe-1",
  account: { project: "prj_123", region: "us-east-1" },
  sponsor,
  supersedes: null,
  isWithheld: false,
  hasPrevious: false,
  carried: null,
  looked: null,
};
const underWay = (change: Partial<Preparation> = {}) =>
  readyImage(3, { state: "under-way", step: "construct", snapshot: null, ...change });
const waits = (code: string) => ({ kind: "wait", reason: { code } });
const carried = { waiting: null };
const refusal = { type: "construction-failed", output: "step 4", minutes: null } as const;
const refused = refuse(underWay({ auxiliary: "S1" }).preparation, refusal);
const refusedImage: Image = { ...readyImage(3), preparation: refused };
const cites = (image: string, preparation: number) => ({ supersedes: { image, preparation } });
const failed = (slot: string, isTold = false) =>
  underWay({ failure: { slot, code: "step-lost", isTold } });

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
  {
    what: "refused",
    image: refusedImage,
    answer: { kind: "refused", image: { image: "image-1", preparation: 3 }, refusal },
  },
  {
    what: "refused, and named",
    image: refusedImage,
    change: cites("image-1", 3),
    answer: waits("constructing"),
    becomes: [4, "s1"],
  },
  {
    what: "refused in the verification, and named: its object is not looked for",
    image: { ...refusedImage, preparation: { ...refused, step: "verify" } },
    change: cites("image-1", 3),
    answer: waits("constructing"),
    becomes: [4, "s1"],
  },
  {
    what: "refused while its object was looked for, and it is gone",
    image: { ...refusedImage, preparation: { ...refused, step: "verify" } },
    change: { looked: { number: 3, isThere: false } },
    answer: { kind: "refused" },
  },
  {
    what: "refused, and another number is named",
    image: refusedImage,
    change: cites("image-1", 2),
    answer: { kind: "refused" },
  },
  {
    what: "refused, and the same number of another image is named",
    image: refusedImage,
    change: cites("image-2", 3),
    answer: { kind: "refused" },
  },
  {
    what: "refused and named, with a stop",
    image: refusedImage,
    change: { ...cites("image-1", 3), isWithheld: true },
    answer: waits("withheld"),
  },
  {
    what: "ready, and named",
    image: readyImage(3),
    change: cites("image-1", 3),
    answer: { kind: "read" },
  },
  {
    what: "being constructed, and named",
    image: underWay(),
    change: { ...cites("image-1", 3), carried },
    answer: waits("constructing"),
  },
  {
    what: "stopped by a failure that its slot did not hear, also with a stop",
    image: failed("s9"),
    change: { sponsor: { ...sponsor, slot: "s9" }, isWithheld: true, hasPrevious: true },
    answer: { kind: "failed", reason: { code: "step-lost" } },
    becomes: [3, "s9"],
  },
  {
    what: "stopped by a failure that was told",
    image: failed("s1", true),
    answer: waits("constructing"),
    becomes: [3, "s1"],
  },
  {
    what: "stopped by the failure of another slot",
    image: failed("s9"),
    answer: waits("constructing"),
    becomes: [3, "s1"],
  },
])("the preparation in force is $what", ({ image, change, answer, becomes }) => {
  const decided = obtain(image, { ...facts, ...change });
  expect(decided.answer).toMatchObject(answer);
  const preparation = decided.image?.preparation;
  expect(preparation && [preparation.number, preparation.sponsor.slot]).toEqual(becomes);
});

test("the one after it only runs when the last auxiliary of the refused one is over", () => {
  const { image } = obtain(refusedImage, { ...facts, ...cites("image-1", 3) });
  expect(image).toMatchObject({ preparation: { before: "S1" }, former: [{ state: "refused" }] });
});

/** What `r` becomes for the auxiliary that runs the step. */
const auxiliaryWith = (change: Partial<Resource>): Resource => ({
  ...born(
    "S1",
    { ...sponsor, id: null, image: { image: "image-1", preparation: 3 } },
    "main",
    null,
  ),
  ...change,
});
const endingFor = (reason: NonNullable<Resource["outcome"]>) => ({
  ending: { reason, looks: { since: "", done: 0, nextAt: "" }, sendings: [] },
});

test.each<{
  what: string;
  auxiliary: Partial<Resource>;
  /** Without one, nothing changes. */
  code?: FailureCode;
}>([
  { what: "it goes on", auxiliary: {} },
  {
    what: "the provider refused to create it",
    auxiliary: { outcome: "provider-failure" },
    code: "provider-failure",
  },
  {
    what: "the provider says that its request is wrong",
    auxiliary: { outcome: "invalid-request" },
    code: "provider-failure",
  },
  {
    what: "its creation had no answer, and it was found",
    auxiliary: endingFor("recovered"),
    code: "provider-failure",
  },
  {
    what: "it did not answer in its time",
    auxiliary: endingFor("not-operable"),
    code: "not-operable",
  },
  { what: "it stopped by itself", auxiliary: { outcome: "vanished" }, code: "step-lost" },
  { what: "its slot ended", auxiliary: { outcome: "slot-unusable" } },
  { what: "the Factory let it go", auxiliary: endingFor("image-changed") },
])("what becomes of a step when $what", ({ auxiliary, code }) => {
  const { preparation } = underWay({ sponsor, auxiliary: "S1" });
  const settled = settle(preparation, auxiliaryWith(auxiliary));
  expect(settled).toEqual(code ? fail(preparation, code) : preparation);
});

const item = (id: string, state: ContractItem["state"] = "met"): ContractItem => ({
  id,
  state,
  found: null,
  required: "",
  detail: null,
});
test.each<{ what: string; items: ContractItem[]; says: ReturnType<typeof judge> }>([
  { what: "everything is met", items: [item("bash"), item("git")], says: "met" },
  { what: "one is missing", items: [item("bash"), item("git", "missing")], says: "unmet" },
  { what: "one is outdated", items: [item("bash", "outdated"), item("git")], says: "unmet" },
  { what: "one failed", items: [item("bash"), item("git", "failed")], says: "unmet" },
  {
    what: "two are not met",
    items: [item("bash", "missing"), item("git", "failed")],
    says: "unmet",
  },
  { what: "one is not there", items: [item("bash")], says: "incomplete" },
  {
    what: "one is not met, and another is not there",
    items: [item("bash", "missing")],
    says: "incomplete",
  },
])("the report of the contract: $what", ({ items, says }) => {
  expect(judge(items, ["bash", "git"])).toBe(says);
});

test("with a clock that went back nobody knows how much passed", () => {
  const at = (time: string) => `2026-12-28T${time}.000Z`;
  expect(secondsSince(at("10:00:00"), at("10:30:00"))).toBe(1800);
  expect(secondsSince(at("10:00:00"), at("09:30:00"))).toBe(1800);
});
