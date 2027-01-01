import type { ChangeSituation } from "@factory/engineering/api/change-situation";
import { obstacleLeft, type Outcome, type Previous, type Unread } from "../domain/ticket/entry.ts";
import type { Work } from "../domain/work/work.ts";
import type { Ask } from "./ask.ts";
import type { createIntegration, Integration } from "./integration.ts";
import type { WorkRepository } from "./ports.ts";

const failed: Unread = { kind: "failed", notBefore: null };

/** What the canceled Works of a ticket left on GitHub that is in the way of another one. */
export function createPrevious(deps: {
  readonly works: WorkRepository;
  readonly integration: Pick<ReturnType<typeof createIntegration>, "read">;
  readonly engineering: { readonly changeSituation: ChangeSituation };
  readonly ask: Ask;
  /** A defect, or nobody answered. */
  readonly onFailure: (ticket: string, error: unknown) => void;
  readonly now: () => string;
}) {
  const { works, integration, ask, now } = deps;
  const { changeSituation } = deps.engineering;

  /** Until somebody repairs its record, here or in Engineering, each try hears the same. */
  function unreadable(ticket: string, unit: string, cycle: number): Unread {
    deps.onFailure(ticket, new Error(`the record of the Work ${unit} cannot be read`));
    return { ...failed, cycle };
  }

  /** null: Engineering has a damaged record of it. `state`: undefined when it was known before that it was merged, and not as a delivery. */
  async function find(
    unit: string,
    cycle: number,
    state: Integration | undefined,
  ): Promise<Previous | null> {
    const change = await changeSituation.read({ unit });
    if (change.kind !== "known") return null;
    const { effects, pullRequest } = change;
    const isUncertain = effects.some(({ type }) => type === "branch" || type === "pull-request");
    const previous = { cycle, isUncertain, pullRequest: null };
    if (pullRequest === null) return previous;
    if (state !== "open" && state !== "integrated" && state !== "undetermined") return previous;
    const since = effects.find(({ type }) => type === "integration")?.since ?? now();
    return { ...previous, pullRequest: { url: pullRequest.url, state, since } };
  }

  /** null: nothing. `body`: of the ticket, if the rest of it was read too. */
  async function read(
    id: string,
    body: string | null,
    signal: AbortSignal,
  ): Promise<Outcome | Unread | null> {
    const all = works.ofTicket(id);
    // There is one for each cycle, in order.
    const damaged = all.findIndex(({ work }) => work === "damaged");
    if (damaged !== -1) return unreadable(id, all[damaged]!.unit, damaged + 1);
    const states = await integration.read(id, signal);
    // The Controller is stopping: whoever asked looks at it.
    if (states === undefined) return failed;
    const left = all.flatMap(({ unit, work }) => {
      const { cycle, registration } = work as Work;
      return registration === "done" ? { unit, cycle } : [];
    });
    const found = await ask(signal, `what the Works of the ticket ${id} left`, () =>
      Promise.all(left.map(({ unit, cycle }) => find(unit, cycle, states.get(unit)))),
    );
    if (found === undefined) return failed;
    // Before what GitHub did not say: of a damaged record, Engineering answers that too.
    const lost = left[found.indexOf(null)];
    if (lost) return unreadable(id, lost.unit, lost.cycle);
    if ([...states.values()].includes("inconclusive")) return failed;
    return obstacleLeft(found as readonly Previous[], body, now());
  }

  return async (...asked: Parameters<typeof read>): ReturnType<typeof read> => {
    try {
      return await read(...asked);
    } catch (error) {
      // The ticket waits, as for GitHub, and tries again. A failure of the work loop would stay after it stops asking to enter.
      deps.onFailure(asked[0], error);
      return failed;
    }
  };
}
