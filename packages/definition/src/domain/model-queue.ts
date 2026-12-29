import type { Profile } from "../api/types.ts";

/** The identity of a queue: what an agent runs with, in order, and not how the team named it. */
export const queueId = (queue: readonly Profile[], sha256: (content: string) => string): string =>
  sha256(
    JSON.stringify(
      queue.map(({ harness, provider, model, reasoning, credential }) => [
        harness,
        provider,
        model,
        reasoning,
        credential,
      ]),
    ),
  );
