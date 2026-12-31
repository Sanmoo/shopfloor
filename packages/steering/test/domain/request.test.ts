import { expect, test } from "vitest";
import { capture, type JudgedComment } from "../../src/domain/ticket/request.ts";

const head = `# acme/app#41: Title
State: open
URL: https://github.com/acme/app/issues/41
Read at: 2026-12-26 10:00 UTC
Request version: R1`;

const comment = (id: number, body: string, change: Partial<JudgedComment> = {}) => ({
  id,
  createdAt: `2026-12-26T09:0${id}:30Z`,
  updatedAt: `2026-12-26T09:0${id}:30Z`,
  author: "ana",
  isOwn: false,
  isPerson: true,
  association: "OWNER",
  isOfTeam: true,
  body,
  ...change,
});
const captured = (body: string, ...comments: readonly JudgedComment[]) =>
  capture({
    reference: "acme/app#41",
    title: "Title",
    url: "https://github.com/acme/app/issues/41",
    readAt: "2026-12-26T10:00:00.000Z",
    body,
    comments,
  });
const whole = { body: null, newestComment: null, comments: 0 };

test("the whole request, with the comments in the order they were written", () => {
  const { text, length, cuts } = captured(
    "The total\nis wrong.",
    comment(2, "Only in 🇧🇷.", { author: "maria" }),
    comment(1, "Since Monday."),
  );
  expect(text).toBe(`${head}

## Description
The total
is wrong.

## Comments (2)

### ana, 2026-12-26 09:01 UTC
Since Monday.

### maria, 2026-12-26 09:02 UTC
Only in 🇧🇷.`);
  // The flag is two characters, of two units each.
  expect(length).toBe(text.length - 2);
  expect(cuts).toEqual(whole);
});

test("a title without anything else is a request", () => {
  expect(captured("")).toEqual({ text: head, length: head.length, cuts: whole });
});

test.for<[string, JudgedComment, isIn: boolean]>([
  ["of who is not of the team", comment(1, "Said", { isOfTeam: false }), false],
  ["with a command", comment(1, "/factory a1 resume"), false],
  ["with a command and a tab", comment(1, "/factory\ta1 resume"), false],
  ["with a command and another line", comment(1, "/factory\na1 resume"), false],
  ["with a command and another line of Windows", comment(1, "/factory\r\na1 resume"), false],
  ["with only the word", comment(1, "/factory"), false],
  ["with a path that begins as a command", comment(1, "/factory/a.ts is wrong"), true],
  ["with a command in the second line", comment(1, "Said\n/factory a1 resume"), true],
  ["with a marker, of a person", comment(1, "<!-- factory:claim:k3v9x0a1b2c3 w1 -->"), true],
])("a comment %s", ([, written, isIn]) => {
  expect(captured("", written).text.includes(written.body)).toBe(isIn);
});

const face = "😀";
test.for([
  { size: 64_000, cut: null },
  { size: 64_001, cut: 64_001 },
])("a description of $size characters", ({ size, cut }) => {
  const { text, cuts } = captured(face.repeat(size));
  const note = "\n\n[cut: only the first 64000 of 64001 characters]";
  expect(text).toBe(`${head}\n\n## Description\n${face.repeat(64_000)}${cut ? note : ""}`);
  expect(cuts).toEqual({ ...whole, body: cut });
});

test("the comments fit up to the last character, and then the oldest ones go, also the small ones", () => {
  const sizes = (...all: readonly number[]) =>
    captured("", ...all.map((size, index) => comment(index + 1, face.repeat(size))));
  expect(sizes(1, 27_999, 50_000, 50_000).cuts).toEqual(whole);

  const { text, cuts } = sizes(1, 28_001, 50_000, 50_000);
  expect(cuts).toEqual({ ...whole, comments: 2 });
  expect(text).toContain("## Comments (2 of 4; the oldest 2 were left out by size)\n\n### ana");
  expect(text.match(/09:0\d/g)).toEqual(["09:03", "09:04"]);
});

test.for([
  { size: 128_000, cut: null },
  { size: 128_001, cut: 128_001 },
])("the newest comment alone, with $size characters, goes as far as it fits", ({ size, cut }) => {
  const { text, cuts } = captured("", comment(1, "Old"), comment(2, face.repeat(size)));
  const note = "\n\n[cut: only the first 128000 of 128001 characters]";
  expect(text).toBe(
    `${head}\n\n## Comments (1 of 2; the oldest 1 were left out by size)\n\n### ana, 2026-12-26 09:02 UTC\n${face.repeat(128_000)}${cut ? note : ""}`,
  );
  expect(cuts).toEqual({ body: null, newestComment: cut, comments: 1 });
});
