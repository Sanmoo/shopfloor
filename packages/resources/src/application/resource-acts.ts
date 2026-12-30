import type { Epoch } from "@factory/administration/api/epoch";
import type { ResourceActs } from "../api/resource-acts.ts";
import { isCheckDue } from "../domain/life.ts";
import { isOpen } from "../domain/resource.ts";
import type { Receipts, ResourceRepository } from "./repositories.ts";

type Answer = Awaited<ReturnType<ResourceActs["verifyAgain"]>>;

export function createResourceActs(deps: {
  readonly resources: ResourceRepository;
  readonly receipts: Receipts;
  readonly epoch: Epoch;
  readonly now: () => string;
  /** There is something to do with this resource. */
  readonly wake: (id: string) => void;
}): ResourceActs {
  const { resources, receipts, now } = deps;
  return {
    async verifyAgain({ command: { id, author }, resource }) {
      const { epoch } = await deps.epoch.current();
      // From here on nothing waits. A command that was already answered gets the same answer from any of the three.
      const receipt = { id, at: now(), author, act: "verify-again", input: { resource } };
      if (Number.parseInt(id, 10) < epoch)
        return receipts.keep<Answer>(receipt, { kind: "stale-epoch" });
      if (!resources.has(resource))
        return receipts.keep<Answer>(receipt, { kind: "unknown-resource" });
      const answer = resources.obey<Answer>(
        resource,
        (current) =>
          isOpen(current)
            ? { aggregate: { ...current, check: receipt.at }, answer: { kind: "accepted" } }
            : { aggregate: current, answer: { kind: "already-settled" } },
        receipt,
      );
      // To wake it for nothing would also hurry what waits for something else, as a creation that the provider refused.
      if (answer.kind === "accepted" && isCheckDue(resources.find(resource)!, now())) {
        deps.wake(resource);
      }
      return answer;
    },
  };
}
