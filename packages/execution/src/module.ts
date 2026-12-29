import { checkIsolation } from "./adapters/agent-process/machine-checks.ts";

/** Whether this machine can isolate an agent: one text for each refusal. None: it can. */
export const machineChecks = (): Promise<readonly string[]> => checkIsolation();
