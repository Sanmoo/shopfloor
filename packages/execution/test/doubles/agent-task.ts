import { agentProgram } from "../../src/adapters/agent-process/space.ts";
import type { Value } from "../../src/api/types.ts";

/** What the program does in a turn. It is the text of the turn, in JSON. */
export type Task =
  | { readonly do: "tell-order" }
  /** Each path: its content, the names in it or the code of the error. And its variables. */
  | { readonly do: "look"; readonly at: readonly string[]; readonly write: readonly string[] }
  /** Leaves behind a process detached from this one, that ignores the signals it can. */
  | { readonly do: "leave-grandchild" }
  /** Reads a file by the Controller, and writes back what came. */
  | { readonly do: "copy-by-host" }
  /** Sends that to the Controller, and does not wait for the answer. */
  | { readonly do: "write-and-wait"; readonly bytes: number }
  /** Asks for a file many times, says that it asked for all, and never reads an answer. */
  | { readonly do: "ask-and-freeze"; readonly times: number }
  | { readonly do: "say"; readonly message: Value }
  | { readonly do: "complain-and-die"; readonly bytes: number }
  | { readonly do: "wait" };

/** What the tests run inside, in the place of the program of the Factory. */
export const testProgram = agentProgram.map((argument) =>
  argument.replace("src/adapters/agent/main.ts", "test/doubles/agent-program.ts"),
);
