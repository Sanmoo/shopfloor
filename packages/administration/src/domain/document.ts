import type { Change } from "../api/types.ts";

/** The path of a field, as the team reads it: `sandboxProviders[0].key`. The one of the whole file is ''. */
export function pathOf(parent: string, part: PropertyKey): string {
  if (typeof part === "number") return `${parent}[${part}]`;
  return parent === "" ? String(part) : `${parent}.${String(part)}`;
}

/** The value and everything inside it, each with its path. */
export function* valuesIn(value: unknown, path = ""): Generator<[path: string, value: unknown]> {
  yield [path, value];
  if (typeof value !== "object" || value === null) return;
  for (const [key, item] of Object.entries(value)) {
    yield* valuesIn(item, pathOf(path, Array.isArray(value) ? Number(key) : key));
  }
}

/** Whether it is one of `parents`, or is inside one. */
export function isInside(path: string, parents: readonly string[]): boolean {
  return parents.some(
    (parent) => `${path}.`.startsWith(`${parent}.`) || path.startsWith(`${parent}[`),
  );
}

/** What the file says, as JSON with the keys in alphabetical order. Two files that say the same have the same document. */
export function documentOf(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item !== "object" || item === null || Array.isArray(item)
      ? item
      : Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))),
  );
}

/** Each value that has nothing inside it, as text, by its path. */
export const leavesOf = (document: string | null): Map<string, string> =>
  new Map(
    [...valuesIn(JSON.parse(document ?? "null"))]
      .filter(([, value]) => typeof value !== "object")
      .map(([path, value]) => [path, String(value)]),
  );

/** `before` null: there was no Configuration. `refused`: what `after` has there is left out, on both sides. */
export function changesBetween(
  before: string | null,
  after: string | null,
  refused: readonly string[],
): Change[] {
  if (after === null) return [];
  const [old, current] = [leavesOf(before), leavesOf(after)];
  return [...new Set([...old.keys(), ...current.keys()])]
    .filter((path) => old.get(path) !== current.get(path) && !isInside(path, refused))
    .map((path) => ({ path, before: old.get(path) ?? null, after: current.get(path) ?? null }));
}
