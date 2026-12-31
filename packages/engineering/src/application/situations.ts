import type { ChangeSituation, KnownChange } from "../api/change-situation.ts";
import type { KnownReadiness, ReadinessSituation } from "../api/readiness-situation.ts";
import type { Change } from "../domain/change.ts";
import { changeNow } from "../domain/situation.ts";
import type { ChangeRepository } from "./ports.ts";

/** From one record, read at once: who asks in the middle of an operation gets what was true before or after each thing that it recorded. */
export function createSituations({
  changes,
}: {
  readonly changes: Pick<ChangeRepository, "read">;
}): { readonly changeSituation: ChangeSituation; readonly readinessSituation: ReadinessSituation } {
  const reading =
    <Known extends object>(knownOf: (change: Change) => Known) =>
    async ({ unit }: { readonly unit: string }) => {
      const change = changes.read(unit);
      if (change === undefined) return { kind: "unknown-unit" } as const;
      if (change === "damaged") return { kind: "unreadable" } as const;
      return { kind: "known", ...knownOf(change) } as const;
    };
  return {
    changeSituation: {
      // Nobody reads the Publication here yet: a branch may already be on GitHub.
      read: reading((change): KnownChange & { readonly readAt: null } => ({
        ...changeNow(change),
        readAt: null,
        publishedVersion: null,
        pullRequest: null,
        effects: [],
      })),
    },
    readinessSituation: {
      read: reading((): KnownReadiness => ({
        state: "none",
        integration: { kind: "no-pull-request" },
        comment: { state: "none", cause: null },
      })),
    },
  };
}
