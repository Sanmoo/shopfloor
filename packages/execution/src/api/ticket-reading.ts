import type { ToolAnswer, ToolCall } from "./types.ts";

export type TicketReading = {
  /** One item, with its comments, from `offset` on: a long one comes in pages. */
  read(
    request: ToolCall & { readonly reference: string; readonly offset: number },
  ): Promise<ToolAnswer>;
};
