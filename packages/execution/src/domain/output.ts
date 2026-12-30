import type { Value } from "../api/types.ts";
import type { Field } from "./process.ts";

/** What the inspection found. `produced`: the activity made a new version, or the current one is not in the pull request yet. */
export type ChangeFacts = {
  readonly produced: boolean;
  readonly exists: boolean;
  readonly hasPullRequest: boolean;
};

const maxAlerts = 20;
const maxAlertCharacters = 500;
const maxAlertsBytes = 8000;

/** Everything that is wrong with what an agent delivered. Empty: it is what the process asks for. */
export function outputProblems({
  fields,
  output,
  change,
  bytesOf,
}: {
  readonly fields: Readonly<Record<string, Field>>;
  /** undefined: the agent stopped without delivering. */
  readonly output: Value | undefined;
  /** null: the activity has no change to inspect. */
  readonly change: ChangeFacts | null;
  /** The size of a text in UTF-8. */
  readonly bytesOf: (text: string) => number;
}): readonly string[] {
  if (output === undefined) return ["No result was delivered."];
  if (output === null || typeof output !== "object" || Array.isArray(output))
    return ["The result must be an object."];

  const given = new Map<string, Value>(Object.entries(output));
  const problems = Object.entries(fields).flatMap(([name, field]) => {
    const value = given.get(name);
    if (value === undefined) return isRequired(field, change) ? [`${name}: required`] : [];
    return field.type === "text"
      ? textProblems(name, value, field.maxLength)
      : alertsProblems(name, value, bytesOf);
  });
  const unknown = [...given.keys()].filter((name) => !Object.hasOwn(fields, name));
  return [...problems, ...unknown.map((name) => `${name}: not a field of this result`)];
}

function isRequired({ presence }: Field, change: ChangeFacts | null): boolean {
  switch (presence) {
    case "required":
      return true;
    case "optional":
      return false;
    case "noPullRequest":
      return change !== null && change.exists && !change.hasPullRequest;
    case "noNewVersion":
      return !change?.produced;
  }
}

function textProblems(path: string, value: Value, limit: number): readonly string[] {
  if (typeof value !== "string") return [`${path}: must be text`];
  if (value === "") return [`${path}: must not be empty`];
  const length = Array.from(value).length;
  return length > limit ? [`${path}: ${length} characters, and the limit is ${limit}`] : [];
}

function alertsProblems(
  path: string,
  value: Value,
  bytesOf: (text: string) => number,
): readonly string[] {
  if (!Array.isArray(value)) return [`${path}: must be a list`];
  const items: readonly Value[] = value;
  const bytes = items
    .filter((item) => typeof item === "string")
    .reduce((total, item) => total + bytesOf(item), 0);
  return [
    ...(items.length > maxAlerts
      ? [`${path}: ${items.length} items, and the limit is ${maxAlerts}`]
      : []),
    ...(bytes > maxAlertsBytes
      ? [`${path}: ${bytes} bytes, and the limit is ${maxAlertsBytes}`]
      : []),
    ...items.flatMap((item, index) => textProblems(`${path}[${index}]`, item, maxAlertCharacters)),
  ];
}

/** What the agent reads when a result comes back to it. */
export const returnedText = (problems: readonly string[]): string =>
  `The Factory did not accept this result. Nothing was lost. Fix every item below and deliver the whole result again.

${problems.join("\n")}`;
