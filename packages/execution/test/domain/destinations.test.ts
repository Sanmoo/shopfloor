import { expect, test } from "vitest";
import { restrictionsNow, type Target } from "../../src/domain/destinations.ts";

const target = (repository: string, allowedDestinations: Target["allowedDestinations"]) => ({
  repository,
  allowedDestinations,
});
const asked = (...allowedDestinations: readonly (readonly string[])[]) => ({
  targets: [{ repository: "acme/App", name: "app" }],
  allowedDestinations,
});

test.each<{ what: string; applied: Readonly<Record<string, Target>>; added: readonly string[][] }>([
  {
    what: "by its repository, in other letters and with another name",
    applied: { shop: target("Acme/app", ["one"]), app: target("acme/other", ["two"]) },
    added: [["one"]],
  },
  {
    what: "by its name, when its repository changed",
    applied: { app: target("acme/renamed", ["two"]) },
    added: [["two"]],
  },
  { what: "nowhere", applied: { other: target("acme/other", ["two"]) }, added: [] },
  { what: "without a list", applied: { app: target("acme/app", null) }, added: [] },
  { what: "with an empty list", applied: { app: target("acme/app", []) }, added: [[]] },
])("the target is in the applied Definition $what", ({ applied, added }) => {
  expect(restrictionsNow(asked(), applied)).toEqual(added);
  expect(restrictionsNow(asked(["one", "two"], []), applied)).toEqual([
    ["one", "two"],
    [],
    ...added,
  ]);
});

test("the list of every target holds", () => {
  const targets = [
    { repository: "acme/app", name: "app" },
    { repository: "acme/api", name: "api" },
  ];
  const applied = { app: target("acme/app", ["one"]), api: target("acme/api", ["two"]) };
  expect(restrictionsNow({ targets, allowedDestinations: [] }, applied)).toEqual([
    ["one"],
    ["two"],
  ]);
});

test("the name of something that every object has is not a target", () => {
  const targets = [{ repository: "acme/app", name: "constructor" }];
  expect(restrictionsNow({ targets, allowedDestinations: [] }, {})).toEqual([]);
});
