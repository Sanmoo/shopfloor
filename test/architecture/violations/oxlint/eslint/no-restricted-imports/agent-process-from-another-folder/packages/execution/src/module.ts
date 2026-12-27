import { runAgent } from "./adapters/agent/run.ts";

export const createExecution = () => ({ run: runAgent });
