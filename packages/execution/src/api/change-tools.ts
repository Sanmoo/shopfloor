import type { ToolAnswer, ToolCall } from "./types.ts";

export type ChangeTools = {
  /** Keeps the commits that the agent made until now in that sandbox. */
  requestPreservation(request: ToolCall & { readonly sandbox: string }): Promise<ToolAnswer>;
};
