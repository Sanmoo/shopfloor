import type { Definition } from "@factory/definition/api/types";

/** The same, with only one attempt for the agent of the first activity. */
export function onceOnly(definition: Definition): Definition {
  const { standard } = definition.processes;
  const [build, ...rest] = standard!.entries.implement;
  if (build?.kind !== "agent") throw new Error("the first activity is of an agent");
  const only = { ...build, limits: { ...build.limits, attempts: 1 } };
  const process = { ...standard!, entries: { implement: [only, ...rest] } };
  return { ...definition, processes: { ...definition.processes, standard: process } };
}
