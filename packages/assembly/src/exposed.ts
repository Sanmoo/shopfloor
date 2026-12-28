import type { Contracts } from "@factory/cli/module";

/** A function of a contract, as it is called from another process. */
export type Exposed = (argument?: unknown) => Promise<unknown>;

/** By subject and by function, with the names in the code. */
export type AnyContracts = Readonly<Record<string, Readonly<Record<string, Exposed>>>>;

/** What they are given runs with the mutex taken: it is a function, which does not leave the process. */
const holdingMutex = new Set(["configuration-hold.whileUnchanged"]);

/** 'installation-control.stop' is `stop`, in the `installationControl` of a module. */
function partsOf(name: string): { subject: string; operation: string } {
  const [subject = "", operation = ""] = name.split(".");
  const words = /-([a-z])/g;
  return {
    subject: subject.replace(words, (_, letter: string) => letter.toUpperCase()),
    operation,
  };
}

/** The function with the name '<subject>.<function>'. No two modules have the same subject. undefined: `names` does not have it, it
 *  holds a mutex, or no module has it. */
export function exposedIn(
  modules: Readonly<Record<string, object>>,
  names: readonly string[],
  name: string,
): Exposed | undefined {
  if (!names.includes(name) || holdingMutex.has(name)) return undefined;
  const { subject, operation } = partsOf(name);
  const owner = Object.values(modules).find((module) => Object.hasOwn(module, subject));
  return (owner as Record<string, Record<string, Exposed>> | undefined)?.[subject]?.[operation];
}

/** Each of the `names` in its place. The CLI is who says the names, and so who knows the types. */
export function contractsOf(names: readonly string[], of: (name: string) => Exposed): Contracts {
  const contracts: Record<string, Record<string, Exposed>> = {};
  for (const name of names) {
    const { subject, operation } = partsOf(name);
    (contracts[subject] ??= {})[operation] = of(name);
  }
  return contracts as unknown as Contracts;
}
