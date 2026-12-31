import type { SandboxPreservation } from "@factory/resources/api/sandbox-preservation";
import type { Change, Debt } from "../domain/change.ts";
import { firstDebtIn, keyOf, paid } from "../domain/episode.ts";
import type { ChangeRepository } from "./ports.ts";

export type Debts = ReturnType<typeof createDebts>;

/**
 * What Resources has to be told about each sandbox, one at a time and in order: it ends a sandbox that is released, whatever comes later.
 * Who caused it pays it before the answer and, after a fall or a failure, the work loop does.
 */
export function createDebts(deps: {
  readonly changes: Pick<ChangeRepository, "find" | "update" | "owing">;
  readonly sandboxPreservation: SandboxPreservation;
}) {
  const { changes, sandboxPreservation } = deps;
  const prefix = "sandbox/";

  async function tell(debt: Debt): Promise<void> {
    const { sandbox: resource } = debt;
    if (debt.act === "release") await sandboxPreservation.release({ resource });
    else {
      const { episode } = debt;
      const { kind } = await sandboxPreservation[debt.act]({ resource, episode });
      if (kind === "another-open")
        throw new Error(`the sandbox ${resource} has an open episode other than ${episode}`);
    }
  }

  /** Two may pay at the same time: to repeat one that was told changes nothing. */
  async function pay(unit: string, sandbox: string): Promise<void> {
    let change = changes.find(unit)!;
    for (;;) {
      const debt = firstDebtIn(change, sandbox);
      if (debt === undefined) return;
      await tell(debt);
      changes.update(unit, (current) => (change = paid(current, debt)));
    }
  }

  const sandboxesOf = ({ debts }: Change) => new Set(debts.map(({ sandbox }) => sandbox));
  return {
    pay,
    isOf: (object: string) => object.startsWith(prefix),
    objects: () =>
      changes
        .owing()
        .flatMap(({ change }) => [...sandboxesOf(change)].map((sandbox) => `${prefix}${sandbox}`)),
    plan(object: string) {
      const sandbox = object.slice(prefix.length);
      const { unit, change } = changes
        .owing()
        .find((owing) => sandboxesOf(owing.change).has(sandbox))!;
      const mark = keyOf(firstDebtIn(change, sandbox)!);
      return { due: [{ name: "settle", mark, run: () => pay(unit, sandbox) }] };
    },
  };
}
