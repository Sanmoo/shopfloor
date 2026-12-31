import { Failure } from "./report.ts";

/** Takes them out of the environment, so that no program started afterwards inherits them. */
export function takeCredentials<Name extends string>(
  ...names: readonly Name[]
): Readonly<Record<Name, string>> {
  const taken = names.map((name) => {
    const value = process.env[name] ?? "";
    delete process.env[name];
    return [name, value] as const;
  });
  const missing = taken.filter(([, value]) => value === "").map(([name]) => name);
  if (missing.length > 0) throw new Failure(`faltam no ambiente: ${missing.join(", ")}`);
  return Object.fromEntries(taken) as Record<Name, string>;
}
