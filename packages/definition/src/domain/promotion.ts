import type { DefinitionVersion } from "../api/types.ts";

/** What a validation relied on, and has to be the same when the candidate enters. */
export type Seen = {
  /** What the candidate depends on, and not the number of the revision. undefined: there is none. */
  readonly configuration: object | undefined;
  readonly applied: DefinitionVersion | null;
  /** The revision of the live bindings of each module, by its name. */
  readonly revisions: Readonly<Record<string, string>>;
};

/** Why what was validated is not worth anything anymore. null: nothing changed. */
export function causeBetween(
  before: Seen,
  now: Seen,
): "configuration" | "definition" | "binding" | null {
  const differs = (part: keyof Seen) => JSON.stringify(before[part]) !== JSON.stringify(now[part]);
  if (differs("configuration")) return "configuration";
  if (differs("applied")) return "definition";
  return differs("revisions") ? "binding" : null;
}
