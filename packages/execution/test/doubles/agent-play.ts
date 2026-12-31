import { agentProgram } from "../../src/adapters/agent-process/space.ts";
import type { Value } from "../../src/api/types.ts";

/** What the program does, one thing after the other. A turn ends at `deliver`, or with the process. */
export type Act =
  /** Keeps the conversation of the samples, and tells what its messages cost, but for the last ones. */
  | { readonly do: "talk"; readonly untold: number }
  | { readonly do: "bash"; readonly command: string }
  | { readonly do: "complain-and-die"; readonly text: string }
  /** Leaves behind a process detached from this one, that ignores the signals it can. */
  | { readonly do: "leave-grandchild" }
  | { readonly do: "deliver"; readonly output: Value };

/**
 * What the tests run inside, in the place of the program of the Factory. `turns`: what it does in each one. An agent that goes on with the conversation
 * of another begins at the second.
 */
export const playing = (turns: readonly (readonly Act[])[]): readonly string[] => [
  ...agentProgram.map((argument) =>
    argument.replace("src/adapters/agent/main.ts", "test/doubles/agent-player.ts"),
  ),
  JSON.stringify(turns),
];
