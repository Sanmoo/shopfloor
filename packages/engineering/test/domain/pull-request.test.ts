import { expect, test } from "vitest";
import { isOwn, type PullRequest } from "../../src/domain/pull-request.ts";

const unit = "9f3a1c2e-5b7d-4c1e-8a90-1d2e3f4a5b6c";
const marker = `<!-- factory:pull-request:k3v9x2m7q1ab ${unit} -->`;
const own: PullRequest = {
  number: 7,
  node: "PR_7",
  url: "https://github.com/acme/shop/pull/7",
  state: "open",
  base: "main",
  firstLine: marker,
  isByFactory: true,
  isFromFork: false,
};

test.for<[what: string, change: Partial<PullRequest>, expected: boolean]>([
  ["the one that it created", {}, true],
  ["merged, and to another target", { state: "merged", base: "release" }, true],
  ["from a fork, with the same name of branch", { isFromFork: true }, false],
  ["of another account, with the marker", { isByFactory: false }, false],
  ["without the marker", { firstLine: "Aceitar cartão" }, false],
  ["with the marker of another unit", { firstLine: marker.replace("9f3a", "0b1c") }, false],
  ["with the marker of a comment", { firstLine: marker.replace("pull-request", "status") }, false],
  ["with something before the marker", { firstLine: `> ${marker}` }, false],
  ["with something after the marker", { firstLine: `${marker} x` }, false],
])("own: %s", ([, change, expected]) => {
  expect(isOwn({ ...own, ...change }, unit)).toBe(expected);
});
