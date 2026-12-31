import type { ResourceChanges } from "@factory/resources/api/resource-changes";
import type { SandboxSituation } from "@factory/resources/api/sandbox-situation";
import { heldIn, vanished } from "../domain/ending.ts";
import type { Debts } from "./debts.ts";
import type { ChangeRepository } from "./ports.ts";

/** A sandbox that ended takes with it what was not saved. Never waits for its turn there: Resources holds its own stop until the answer. */
export function createResourceChanges(deps: {
  readonly changes: Pick<ChangeRepository, "find" | "update">;
  readonly debts: Pick<Debts, "pay">;
  readonly sandboxSituation: Pick<SandboxSituation, "read">;
  readonly now: () => string;
}): ResourceChanges {
  const { changes, debts } = deps;
  return {
    async changed({ owner: { unit } }) {
      const change = changes.find(unit);
      for (const { sandbox } of change ? heldIn(change) : []) {
        const { kind } = await deps.sandboxSituation.read({ resource: sandbox });
        if (kind !== "ceased") continue;
        changes.update(unit, (current) => {
          // It may have got an outcome in the meantime.
          const held = heldIn(current).find((code) => code.sandbox === sandbox);
          return held ? vanished(current, held, deps.now()) : current;
        });
        await debts.pay(unit, sandbox);
      }
      return { kind: "noted" };
    },
  };
}
