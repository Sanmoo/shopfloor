import type { Change } from "../api/definition-application.ts";
import type { Content } from "./content.ts";
import { definitionOf } from "./definition.ts";
import { pathOf } from "./diagnostic.ts";
import { byPath, type VersionFile } from "./version.ts";

/** What is compared of a version. `files`: the whole list. */
export type Comparable = { readonly content: Content; readonly files: readonly VersionFile[] };

/** What a running Work takes from the version applied now, and not from its own. */
const reachesRunning =
  /^(profiles|agents\.[^.]+\.models|targets\.[^.]+\.(allowedDestinations|changesWorkflows))\b/;

/** Each value with nothing inside it, as JSON, by its path. */
function* valuesIn(value: unknown, path = ""): Generator<[path: string, value: string]> {
  if (value === null || value === undefined) return;
  const items = typeof value === "object" ? Object.entries(value) : [];
  if (items.length === 0) yield [path, JSON.stringify(value)];
  for (const [key, item] of items) {
    yield* valuesIn(item, pathOf(path, Array.isArray(value) ? Number(key) : key));
  }
}

function valuesOf({ content }: Comparable): Map<string, string> {
  const { profiles, agents } = content;
  // Every commit is another version, and a prompt is compared as a file.
  const { version: _version, prompts: _prompts, ...rest } = definitionOf("@", content);
  return new Map(valuesIn({ profiles, ...rest, agents }));
}

const filesOf = ({ files }: Comparable) =>
  byPath(files.filter(({ path }) => /^(prompts|skills|environments)\//.test(path)));

function compare(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
  shown: (value: string | undefined) => string | null,
): Change[] {
  return [...new Set([...after.keys(), ...before.keys()])]
    .filter((path) => before.get(path) !== after.get(path))
    .map((path) => ({
      path,
      change: !before.has(path) ? "added" : after.has(path) ? "changed" : "removed",
      before: shown(before.get(path)),
      after: shown(after.get(path)),
      reachesRunning: reachesRunning.test(path),
    }));
}

/** The values, and then the files. */
export const changesBetween = (before: Comparable, after: Comparable): Change[] => [
  ...compare(valuesOf(before), valuesOf(after), (value) => value ?? null),
  ...compare(filesOf(before), filesOf(after), () => null),
];
