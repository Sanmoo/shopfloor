import type { Invocation } from "../domain/invocation.ts";
import type { Supervisors } from "./ports.ts";

/**
 * What is not proved yet of an agent that may still act: that its process ended, or that no tool of the Factory owes it an answer. null: nothing. To
 * keep its session and end its accesses comes later, also with another Controller.
 */
export const unprovenOf = (
  supervisors: Supervisors,
  { id, goneAt }: Invocation,
): "process" | "tool" | null => {
  if (goneAt === null) return "process";
  return supervisors.get(id)?.isAwaitingTool() ? "tool" : null;
};
