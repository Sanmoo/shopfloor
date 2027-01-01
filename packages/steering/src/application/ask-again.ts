import type { ChangeActs } from "@factory/engineering/api/change-acts";
import type { AskedAgain } from "../domain/commands/given.ts";
import type { Ask } from "./ask.ts";

/**
 * Asks Engineering for one more try, which ends later. `already-closed` and `already-settled`: there is nothing to try any more. In the last two,
 * nothing was done with that identity, and nothing ever is. undefined: the Controller is stopping.
 */
export const createAskAgain =
  ({
    engineering: { changeActs },
    ask,
  }: {
    readonly engineering: { readonly changeActs: ChangeActs };
    readonly ask: Ask;
  }) =>
  async (
    { kind, id, unit, of }: Pick<AskedAgain, "kind" | "id" | "unit" | "of">,
    author: string,
    signal: AbortSignal,
  ): Promise<
    "accepted" | "already-closed" | "already-settled" | "run-still-open" | "stale-epoch" | undefined
  > => {
    const request = { command: { id, author }, unit };
    const what = `${kind} ${id} of the unit ${unit}`;
    const answer = await ask(signal, what, async () =>
      kind === "look-again"
        ? await changeActs.checkAgain({ ...request, effect: of })
        : await changeActs.preserveAgain({ ...request, episode: of }),
    );
    switch (answer?.kind) {
      case undefined:
      case "accepted":
      case "already-closed":
      case "already-settled":
      case "run-still-open":
      case "stale-epoch":
        return answer?.kind;
      case "conflict":
      case "unknown-episode":
      case "unknown-effect":
        throw new Error(`Engineering did not take ${what}: ${answer.kind}`);
    }
  };
