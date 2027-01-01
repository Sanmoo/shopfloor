import { expect, test } from "vitest";
import { closingsIn, harmless } from "../../src/domain/agent-text.ts";

test.for([
  ["Fixes #12", "Fixes #12"],
  ["Pay by card\n\nIt fixes GH-12, and that is all.", "fixes GH-12"],
  ["Resolved acme/api.js#12", "Resolved acme/api.js#12"],
  ["fix https://github.com/acme/app/issues/12", "fix https://github.com/acme/app/issues/12"],
  ["Closes http://github.com/acme/app/pull/12.", "Closes http://github.com/acme/app/pull/12"],
  ["CLOSES: #12", "CLOSES: #12"],
  ["fix:#12", "fix:#12"],
  // The line ended between the two.
  ["Pay by card, which closed\r\n  #12", "closed\r\n  #12"],
  ['Revert "Pay by card (resolve #12)"', "resolve #12"],
  ["close #1, closes #2, closed #3", "close #1", "closes #2", "closed #3"],
  ["resolves #4 and fixed #5", "resolves #4", "fixed #5"],
])("the message of a commit closes an issue: %j", ([message, ...closings]) => {
  expect(closingsIn(message!)).toEqual(closings);
  // What sends a commit back is never left as it was in a description.
  expect(closingsIn(harmless(message!))).toEqual([]);
});

test.for([
  "Fixes the parser",
  "fix: closes the file",
  "fix(cart): sum the total, as #12 asks",
  "fix: sum the total (#12)",
  "Close the file before #12",
  "Prefixes #12, encloses #12, préfixes #12, total_fix #12",
  "Fixes#12",
  "Fixes #12th",
  "Fixes #total, closes GH-x",
  "Fixes GH#12",
  "Fixes https://www.github.com/acme/app/issues/12",
  "Fixes https://gitlab.com/acme/app/issues/12",
  "Add the fixes\n\n#12 asks for them",
  "For #12, GH-12",
])("the message of a commit closes nothing: %j", (message) => {
  expect(closingsIn(message)).toEqual([]);
});

test("a message made to be slow is read at once", () => {
  const long = ["fix ", "fix:\n ", "fix a/"].map((each) => each.repeat(100_000));
  for (const message of [...long, `fix${" ".repeat(300_000)}`, `fix ${"a".repeat(300_000)}`])
    expect(closingsIn(message)).toEqual([]);
});
