import type { RequiredEnd } from "../domain/invocation.ts";
import { accountOf, type ModelOfAccount } from "../domain/quota.ts";
import type { Run } from "../domain/run.ts";
import { beginDelegation, endDelegation, runDelegationWith } from "../domain/turn.ts";
import type { AgentHost, AgentOrder, Refused } from "./agent-port.ts";
import type { RunRecord } from "./ports.ts";
import type { Quotas } from "./quotas.ts";

type Begun = Awaited<ReturnType<AgentHost["beginDelegation"]>>;
type Open = {
  readonly agent: string;
  readonly queue: AgentOrder["delegates"][number]["queue"];
  /** In the queue: the one in use, or the next to look at. */
  index: number;
  /** The ones of the queue that failed, or were skipped, for lack of it. */
  readonly withoutQuota: ModelOfAccount[];
  /** Why the last one that was skipped may not run. */
  reason: string;
};

/** Never answered: the invocation has to end, and the process hears it in another way. */
export const never = <Answer>(): Promise<Answer> => new Promise(() => undefined);

/** The delegations of one invocation. */
export function createDelegations(deps: {
  readonly invocation: string;
  readonly delegates: () => AgentOrder["delegates"];
  /** The identity of the queue of models that each of them had when the invocation began. */
  readonly queueOf: (agent: string) => string;
  /** How many may go on at the same time. */
  readonly ceiling: () => Promise<number>;
  readonly quotas: Quotas;
  readonly refused: Refused;
  readonly now: () => string;
  /** Whether the turn goes on, and nobody asked the invocation to end. */
  readonly isOpen: () => boolean;
  readonly change: (decide: (current: Run) => Run, records?: readonly RunRecord[]) => void;
  readonly finish: (end: RequiredEnd, records?: readonly RunRecord[]) => void;
}): Pick<AgentHost, "beginDelegation" | "nextProfile" | "endDelegation"> & {
  /** Nobody waits for a place any more. */
  readonly refuseWaiting: () => void;
} {
  const { invocation, change, now } = deps;
  const waiting: { readonly agent: string; readonly answer: (begun: Begun) => void }[] = [];
  const open = new Map<string, Open>();
  let count = 0;

  function begin(agent: string): Begun {
    // It becomes the name of a folder.
    const id = `d${++count}`;
    const { queue } = deps.delegates().find(({ name }) => name === agent)!;
    change((run) => beginDelegation(run, invocation, { id, agent, from: now() }));
    open.set(id, { agent, queue, index: 0, withoutQuota: [], reason: "no model may be used now" });
    return { kind: "begun", delegation: id };
  }

  function refuseWaiting(): void {
    for (const { answer } of waiting.splice(0)) answer(deps.refused);
  }

  /** In the order in which they asked. */
  async function admit(): Promise<void> {
    const ceiling = await deps.ceiling();
    if (!deps.isOpen()) refuseWaiting();
    for (const { agent, answer } of waiting.splice(0, ceiling - open.size)) {
      answer(begin(agent));
    }
  }

  /** Where the first profile that may run is, from the current place on. */
  function findProfile(delegation: Open): number | undefined {
    for (const [index, { profile, unavailable }] of delegation.queue.entries()) {
      if (index < delegation.index) continue;
      if (unavailable) delegation.reason = unavailable.fact.text;
      else if (deps.quotas.until(profile) !== null)
        delegation.withoutQuota.push(accountOf(profile));
      else return index;
    }
    return undefined;
  }

  return {
    refuseWaiting,
    async beginDelegation({ agent }) {
      const { promise, resolve } = Promise.withResolvers<Begun>();
      waiting.push({ agent, answer: resolve });
      await admit();
      return await promise;
    },
    async nextProfile({ delegation, failure }) {
      if (!deps.isOpen()) return await never();
      const found = open.get(delegation);
      if (!found) throw new Error(`the delegation ${delegation} is not open`);
      const records: RunRecord[] = [];
      if (failure?.category === "quota") {
        const { profile } = found.queue[found.index]!;
        records.push(deps.quotas.failed(profile, failure.resetsAt));
        found.withoutQuota.push(accountOf(profile));
      }
      // Another model would get the same request.
      if (failure?.category === "request") found.index = found.queue.length;
      else if (failure) found.index += 1;
      const index = findProfile(found);
      if (index !== undefined) {
        found.index = index;
        const { profile } = found.queue[index]!;
        change((run) => runDelegationWith(run, invocation, delegation, profile), records);
        return { kind: "use", index };
      }
      const { agent, withoutQuota: models } = found;
      if (models.length > 0) {
        const queue = deps.queueOf(agent);
        deps.finish({ at: now(), cause: "delegate-quota", agent, queue, models }, records);
        return await never();
      }
      // It goes in the middle of a sentence.
      return { kind: "over", text: found.reason.replace(/\.$/, "") };
    },
    async endDelegation({ delegation, outcome }) {
      change((run) => endDelegation(run, invocation, delegation, { to: now(), outcome }));
      open.delete(delegation);
      await admit();
    },
  };
}
