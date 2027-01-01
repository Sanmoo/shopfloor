import type { Value } from "../../src/api/types.ts";
import type { AgentOrder, FailureCategory, TurnMessage } from "../../src/application/agent-port.ts";

/** One message of the model, or something the agent process does. A turn ends at `deliver`, `fail` or `die`, or at the end of the list. */
export type Move = { readonly costMicroUsd?: number | null } & (
  | // null: unknown. Absent: 10 000
    { readonly calls: readonly { readonly tool: string; readonly input: Value }[] } // waits for every answer
  | { readonly delegate: string; readonly prompt: string; readonly turn: readonly Move[] }
  | { readonly deliver: Value }
  | { readonly say: string }
  | { readonly fail: FailureCategory; readonly text: string; readonly resetsAt?: string }
  | { readonly hang: true }
  | { readonly die: true }
  | { readonly act: () => Promise<void> }
); // only in memory: such as a commit in the workspace of Engineering

/** `number` counts the turns of that agent in that run, from 1, also across invocations. */
export type AgentTurn = {
  readonly order: AgentOrder;
  readonly message: TurnMessage;
  readonly number: number;
};
export type AgentScript = (turn: AgentTurn) => readonly Move[];
