import { expect, test } from "vitest";
import { noPullRequest, settledWith } from "../../src/domain/own-pull-request.ts";
import { looked, newPublication } from "../../src/domain/publication.ts";

const at = "2026-12-26T10:00:00.000Z";
const asked = { attempt: 1, request: 1, version: "c1", title: "T", body: "B", show: [] };
const change = { versions: [{ tip: "c1", promotedAt: at }] };
const open = { number: 7, node: "PR_7", url: "https://x", state: "open" } as const;
const published = looked(
  newPublication({ unit: "w1", run: "r1", position: "1" }, asked, at),
  0,
  { kind: "linked", branch: "factory/42", pullRequest: open },
  at,
);

test("the link comes from the publication that made it, only once: what was seen of it later stays", () => {
  const linked = settledWith(noPullRequest, [published], change);
  expect(linked).toEqual({ tip: "c1", linked: open });
  const closed = { ...linked, linked: { ...open, state: "closed" } } as const;
  expect(settledWith(closed, [published], change)).toBe(closed);
});
