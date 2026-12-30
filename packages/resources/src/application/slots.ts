import type { ConfigurationHold } from "@factory/administration/api/configuration-hold";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { SandboxProviders } from "@factory/administration/api/sandbox-providers";
import type { Slots } from "../api/slots.ts";
import { end, grant, known } from "../domain/execution-capacity.ts";
import { reasonOf } from "../domain/reason.ts";
import type { ExecutionCapacityRepository } from "./repositories.ts";
import type { SlotEnd } from "./slot-end.ts";

export function createSlots(deps: {
  readonly capacity: ExecutionCapacityRepository;
  readonly configurationHold: ConfigurationHold;
  readonly operatingCondition: OperatingCondition;
  readonly sandboxProviders: SandboxProviders;
  readonly slotEnd: SlotEnd;
  readonly now: () => string;
  /** There is something to do with this resource. */
  readonly wake: (id: string) => void;
}): Slots {
  const { capacity, configurationHold, operatingCondition, sandboxProviders, slotEnd } = deps;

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
        return capacity.update(need.id, (current) =>
          grant(current, need, configured.providers, deps.now()),
        );
      });
      return result;
    },
    async read({ id }) {
      const allocation = capacity.find(id).find((other) => other.id === id);
      return { kind: allocation?.state ?? "unknown" };
    },
    async end(need) {
      const { kind } = capacity.update(need.id, (current) => end(current, need, deps.now()));
      if (kind !== "ending") return { kind };
      for (const id of slotEnd.dismiss(need.id)) deps.wake(id);
      return { kind: (await slotEnd.conclude(need.id)) ? "ended" : "ending" };
    },
  };
}
