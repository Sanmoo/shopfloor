import { expect, test } from "vitest";
import { checkConfiguration } from "../../src/adapters/configuration.ts";
import { changesBetween } from "../../src/domain/document.ts";
import { added, changed, complete, example } from "./example.ts";

const check = (text: string) => checkConfiguration(Buffer.from(text));
const documentOf = (text: string) => check(text).document;

/** What the team sees when the file goes from one text to the other. */
function changes(before: string | null, after: string) {
  const { document, refused } = check(after);
  return changesBetween(before && documentOf(before), document, refused);
}

const reserva = `  - name: reserva
    type: lizard
    capacity: 1
    key: other-key
    project: prj_456
`;

test("a comment, the quotes and the order of the keys do not change the document", () => {
  const [head = "", tail = ""] = complete.split("githubApp:");
  for (const same of [
    complete.replace("branch: main", "branch: main # ours"),
    complete.replace("branch: main", 'branch: "main"'),
    complete.replace("  branch: main\n  apply: explicit\n", "  apply: explicit\n  branch: main\n"),
    `githubApp:${tail}${head}`,
  ]) {
    expect(same).not.toBe(complete);
    expect(documentOf(same)).toBe(documentOf(complete));
  }
});

test("the order of the providers changes the document", () => {
  const main = example.slice(example.indexOf("  - name"));
  const head = example.slice(0, example.indexOf("  - name"));
  expect(documentOf(head + main + reserva)).not.toBe(documentOf(head + reserva + main));
});

test("without a Configuration before, every field is new", () => {
  expect(changes(null, example)).toEqual(
    [
      ["definition.apply", "explicit"],
      ["definition.branch", "main"],
      ["definition.repository", "acme/factory-definition"],
      ["githubApp.id", "123456"],
      ["githubApp.privateKey", "github-app.pem"],
      ["sandboxProviders[0].capacity", "1"],
      ["sandboxProviders[0].key", "lizard-key"],
      ["sandboxProviders[0].name", "main"],
      ["sandboxProviders[0].project", "prj_123"],
      ["sandboxProviders[0].type", "lizard"],
      ["version", "1"],
    ].map(([path, after]) => ({ path, before: null, after })),
  );
});

test("a provider is compared with the one in the same place", () => {
  const two = changed("capacity: 1", "capacity: 0") + reserva;
  const change = (field: string, before: string | null, after: string | null) => ({
    path: `sandboxProviders${field}`,
    before,
    after,
  });
  const fields = [
    ["[1].capacity", "1"],
    ["[1].key", "other-key"],
    ["[1].name", "reserva"],
    ["[1].project", "prj_456"],
    ["[1].type", "lizard"],
  ] as const;

  expect(changes(example, two)).toEqual([
    change("[0].capacity", "1", "0"),
    ...fields.map(([field, value]) => change(field, null, value)),
  ]);
  expect(changes(two, example)).toEqual([
    change("[0].capacity", "0", "1"),
    ...fields.map(([field, value]) => change(field, value, null)),
  ]);
});

test("a field that was refused stays out of the changes", () => {
  const long = complete.replace("lizard-key", "k".repeat(65)).replace("Retries: 5", "Retries: 7");
  expect(changes(complete, `${long}piRetrie: 1\n`)).toEqual([
    { path: "piRetries", before: "5", after: "7" },
  ]);
  // The rest of the provider was not checked.
  expect(changes(example, changed("lizard\n    capacity: 1", "docker\n    capacity: 3"))).toEqual(
    [],
  );
  // The sum is of no field.
  expect(changes(example, changed("capacity: 1", "capacity: 3"))).toEqual([
    { path: "sandboxProviders[0].capacity", before: "1", after: "3" },
  ]);
});

test("a file that is not YAML, or is of another version, has no changes", () => {
  expect(changes(example, added("version: 1"))).toEqual([]);
  expect(changes(example, changed("version: 1", "version: 2"))).toEqual([]);
});
