import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gh, owner } from "./github-cli.ts";

const environment = ["--env", "release", "--repo", `${owner}/shopfloor`];

/** Only the acceptance uses it, in the Actions, so no copy of it stays on this machine. */
const withoutLocalCopy = "CLAUDE_CODE_OAUTH_TOKEN";

const folder = (): string => join(homedir(), ".config", "shopfloor-acceptance");
const copyOf = (name: string): string => join(folder(), name);
/** Exists only while a value is being stored: one left behind means that GitHub and the copy may differ. */
const unfinished = (name: string): string => `${copyOf(name)}.new`;

export async function areStored(names: readonly string[]): Promise<boolean> {
  const listed = JSON.parse(
    await gh(["secret", "list", ...environment, "--json", "name"]),
  ) as readonly { name: string }[];
  return names.every(
    (name) =>
      listed.some((secret) => secret.name === name) &&
      (name === withoutLocalCopy || (existsSync(copyOf(name)) && !existsSync(unfinished(name)))),
  );
}

/** The local copies, or nothing when one of them is missing or may differ from what GitHub has. */
export function load<Name extends string>(
  names: readonly Name[],
): Record<Name, string> | undefined {
  if (names.some((name) => !existsSync(copyOf(name)) || existsSync(unfinished(name))))
    return undefined;
  return Object.fromEntries(
    names.map((name) => [name, readFileSync(copyOf(name), "utf8")]),
  ) as Record<Name, string>;
}

/** GitHub never gives a secret back, so each value also goes to a file that only its owner reads. */
export async function store(values: Readonly<Record<string, string>>): Promise<void> {
  const copied = Object.entries(values).filter(([name]) => name !== withoutLocalCopy);
  if (copied.length > 0) {
    mkdirSync(folder(), { recursive: true, mode: 0o700 });
    chmodSync(folder(), 0o700);
  }
  for (const [name, value] of copied) writeFileSync(unfinished(name), value, { mode: 0o600 });
  for (const [name, value] of Object.entries(values))
    await gh(["secret", "set", name, ...environment], value);
  for (const [name] of copied) renameSync(unfinished(name), copyOf(name));
}
