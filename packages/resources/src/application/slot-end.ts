import type { SlotChanges } from "../api/slot-changes.ts";
import { dismiss, holding, isDismissable } from "../domain/ending.ts";
import { conclude } from "../domain/execution-capacity.ts";
import type { ExecutionCapacityRepository, ResourceRepository } from "./repositories.ts";

export type SlotEnd = ReturnType<typeof createSlotEnd>;

/** What is left to do after an allocation begins to end: at once, after a fact of a sandbox, or after a fall. */
export function createSlotEnd(deps: {
  readonly capacity: ExecutionCapacityRepository;
  readonly resources: ResourceRepository;
  readonly slotChanges: SlotChanges;
  readonly now: () => string;
  readonly reportLostHint: (error: unknown) => void;
}) {
  const { capacity, resources } = deps;
  const isFree = (slot: string) =>
    resources.ofSlot(slot).every((resource) => holding(resource).length === 0);

  /** There is a free slot. */
  async function hint(): Promise<void> {
    try {
      await deps.slotChanges.changed();
    } catch (error) {
      // The slot is free anyway: to lose the hint only costs time to who waits for one.
      deps.reportLostHint(error);
    }
  }

  return {
    isFree,
    hint,
    /** Answers the sandboxes of the slot that changed. */
    dismiss(slot: string): readonly string[] {
      const dismissed = resources.ofSlot(slot).filter(isDismissable);
      for (const { id } of dismissed) {
        resources.update(id, (current) => ({
          aggregate: dismiss(current, deps.now()),
          answer: { kind: "dismissed" },
        }));
      }
      return dismissed.map(({ id }) => id);
    },
    /** Whether the slot is free now. */
    async conclude(slot: string): Promise<boolean> {
      if (!isFree(slot)) return false;
      const { kind } = capacity.update(slot, (current) => conclude(current, slot, deps.now()));
      if (kind === "concluded") await hint();
      return true;
    },
  };
}
