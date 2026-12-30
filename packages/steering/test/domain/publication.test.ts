import { expect, test } from "vitest";
import {
  type Comment,
  publicationIn,
  recognize,
  type Recognized,
} from "../../src/domain/ticket/publication.ts";

const id = "k3v9x0a1b2c3";
const unit = "0f9b6c1e-6f0e-4f0b-9d5e-2a1c3b4d5e6f";
const claim = `<!-- factory:claim:${id} w1 ${unit} -->`;
const marker = { type: "claim", id, number: "w1", unit };
const comment = (body: string, isOwn = true, number = 1): Comment => ({
  id: number,
  createdAt: "2026-12-26T10:00:00Z",
  isOwn,
  body,
});

test.for<[string, Comment, registered: readonly string[], Recognized]>([
  ["registered", comment(`${claim}\nText`), ["another", id], { kind: "publication", marker }],
  ["with other ends of line", comment(`${claim}\r\nText`), [id], { kind: "publication", marker }],
  [
    "a notice without a number",
    comment(`<!-- factory:notice:${id} -->\nText`),
    [id],
    { kind: "publication", marker: { type: "notice", id, number: null, unit: null } },
  ],
  ["not registered", comment(claim), ["another"], { kind: "unregistered", marker }],
  [
    "of another form",
    comment("<!-- factory:claim -->"),
    [id],
    { kind: "unregistered", marker: null },
  ],
  ["without a marker", comment("Text"), [id], { kind: "nothing" }],
  ["with it only in the second line", comment(`Text\n${claim}`), [id], { kind: "nothing" }],
  ["with something before it", comment(` ${claim}`), [id], { kind: "nothing" }],
  ["of somebody else, with the marker", comment(claim, false), [id], { kind: "ordinary" }],
  ["of somebody else, without it", comment("Text", false), [id], { kind: "ordinary" }],
])("a comment %s", ([, written, registered, expected]) => {
  expect(recognize(written, registered)).toEqual(expected);
});

test("of two copies the older one counts, in any order, and never the one of somebody else", () => {
  const copies = [comment(claim, true, 9), comment(claim, true, 7), comment(claim, false, 5)];
  expect(publicationIn(copies, id)?.id).toBe(7);
  expect(publicationIn(copies.toReversed(), id)?.id).toBe(7);
  expect(publicationIn(copies, "another")).toBeUndefined();
});
