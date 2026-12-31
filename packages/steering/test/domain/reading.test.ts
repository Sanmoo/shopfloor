import { expect, test } from "vitest";
import { pageOf } from "../../src/domain/texts/reading.ts";
import { referenceIn } from "../../src/domain/ticket/reference.ts";

test.for<[text: string, repository: string | null, number: number]>([
  ["#12", null, 12],
  ["acme/app#12", "acme/app", 12],
  ["Acme/My.App_1-x#999999999", "Acme/My.App_1-x", 999_999_999],
  ["https://github.com/acme/app/issues/12", "acme/app", 12],
  ["HTTPS://GitHub.com/acme/app/issues/12", "acme/app", 12],
  ["https://github.com/acme/app/pull/12", "acme/app", 12],
])("%s is a reference", ([text, repository, number]) => {
  expect(referenceIn(text)).toEqual({ repository, number });
});

test.for([
  "",
  "12",
  "#0",
  "#012",
  "#1234567890",
  "#12 ",
  "#12\n",
  "#12\n#13",
  "app#12",
  "acme/app/x#12",
  "acme/app 12",
  "http://github.com/acme/app/issues/12",
  "https://github.com.evil.example/acme/app/issues/12",
  "https://evil.example/https://github.com/acme/app/issues/12",
  "https://github.com@evil.example/acme/app/issues/12",
  "https://api.github.com/repos/acme/app/issues/12",
  "https://github.com/acme/app/issues/12/../../../other/app/issues/12",
  "https://github.com/acme/app/issues/12#issuecomment-1",
  "https://github.com/acme/app/discussions/12",
])("%j is no reference", (text) => {
  expect(referenceIn(text)).toBeNull();
});

const face = "😀";
test("a text comes in pages of 20000 characters, each one with where the next one begins", () => {
  const text = `${face.repeat(20_000)}${"b".repeat(20_000)}c`;
  expect(pageOf(text, 0)).toEqual({
    kind: "answered",
    text: `${face.repeat(20_000)}\n[characters 0 to 20000 of 40001; call readTracker again with offset 20000]`,
  });
  expect(pageOf(text, 20_000).text).toBe(
    `${"b".repeat(20_000)}\n[characters 20000 to 40000 of 40001; call readTracker again with offset 40000]`,
  );
  expect(pageOf(text, 40_000).text).toBe("c\n[end: 40001 characters]");
  expect(pageOf(text, 20_001).text).toBe(`${"b".repeat(19_999)}c\n[end: 40001 characters]`);
  for (const offset of [40_001, 50_000])
    expect(pageOf(text, offset)).toEqual({
      kind: "tool-error",
      text: "invalid-offset: the text has 40001 characters.",
    });
});

test.for<[offset: number, page: string]>([
  [0, "Head\n> ### ana\nEnd"],
  [2, "ad\n> ### ana\nEnd"],
  [5, "> ### ana\nEnd"],
  [7, "> ### ana\nEnd"],
  [11, "> ana\nEnd"],
  [15, "End"],
])("a page from %i on, in a text with a quote, says what is quoted", ([offset, page]) => {
  expect(pageOf("Head\n> ### ana\nEnd", offset).text).toBe(`${page}\n[end: 18 characters]`);
});
