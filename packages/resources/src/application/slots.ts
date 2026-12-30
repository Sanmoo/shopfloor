import type { ConfigurationHold } from "@factory/administration/api/configuration-hold";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { SandboxProviders } from "@factory/administration/api/sandbox-providers";
import type { SlotChanges } from "../api/slot-changes.ts";
import type { Slots } from "../api/slots.ts";
import { end, grant, known } from "../domain/execution-capacity.ts";
import { reasonOf } from "../domain/reason.ts";
import type { ExecutionCapacityRepository } from "./repositories.ts";

export function createSlots(deps: {
  readonly capacity: ExecutionCapacityRepository;
  readonly configurationHold: ConfigurationHold;
  readonly operatingCondition: OperatingCondition;
  readonly sandboxProviders: SandboxProviders;
  readonly slotChanges: SlotChanges;
  readonly reportLostHint: (error: unknown) => void;
}): Slots {
  const { capacity, configurationHold, operatingCondition, sandboxProviders, slotChanges } = deps;

  return {
    async request(need) {
      const answer = known(capacity.find(need.id), need);
      if (answer) return answer;
      const { result } = await configurationHold.whileUnchanged(async () => {
        const configured = await sandboxProviders.current();
        // The last question: the Configuration is held, and a stop may begin at any time.
        const condition = await operatingCondition.check({ act: "start" });
        if (condition.kind === "withheld") {
          return { kind: "unavailable", reason: reasonOf("withheld") } as const;
        }
        if (configured.kind === "not-configured") {
          return { kind: "unavailable", reason: reasonOf("not-configured") } as const;
        }
        return capacity.update(need.id, (current) => grant(current, need, configured.providers));
      });
      return result;
    },
    async read({ id }) {
      const allocation = capacity.find(id).find((other) => other.id === id);
      return { kind: allocation?.state ?? "unknown" };
    },
    async end(need) {
      const before = known(capacity.find(need.id), need);
      const answer = capacity.update(need.id, (current) => end(current, need));
      if (before?.kind === "granted") {
        try {
          await slotChanges.changed();
        } catch (error) {
          // The slot is already free: to lose the hint only costs time to who waits for one.
          deps.reportLostHint(error);
        }
      }
      return answer;
    },
  };
}
