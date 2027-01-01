import { afterFirst, type Asked, type Followed } from "../domain/cycle.ts";
import { observed, type Sighting } from "../domain/own-pull-request.ts";
import type { OwnPullRequestRepository, PullRequestReadings } from "./ports.ts";
import { twoAtATime } from "./two-at-a-time.ts";

/** `recorded`: the units of the ones that came, and whose record has it now. */
type Answered = Asked & { readonly recorded: readonly string[] };
export type ReadPullRequests = ReturnType<typeof createReadPullRequests>;

/** Reads pull requests of the Factory, in groups of one request each, and records what each one shows. It decides nothing with it. */
export function createReadPullRequests(deps: {
  readonly pullRequests: Pick<OwnPullRequestRepository, "find" | "save">;
  readonly readings: Pick<PullRequestReadings, "read">;
  /** One could not be recorded, and the others were. */
  readonly onFailure: (unit: string, error: unknown) => void;
  readonly now: () => string;
}) {
  const { pullRequests, readings, onFailure, now } = deps;

  /** Reads it again: a publication may have changed it while GitHub answered. Says whether the record has it now: if the clock went back, it may keep the one of before. */
  function record(unit: string, seen: Sighting): boolean {
    const own = pullRequests.find(unit)!;
    const linked = observed(own.linked!, seen, now());
    if (linked !== own.linked) pullRequests.save(unit, { ...own, linked });
    return linked.state === "merged" || linked.readAt === seen.sentAt;
  }

  return async (
    groups: readonly (readonly Followed[])[],
    purpose: Parameters<PullRequestReadings["read"]>[2],
    signal: AbortSignal,
    cycle: Parameters<typeof afterFirst>[0],
  ) => {
    async function ask(group: readonly Followed[]): Promise<Answered> {
      const nodes = group.map(({ node }) => node);
      const reading = await readings.read(nodes, signal, purpose);
      const recorded: string[] = [];
      if (reading.kind === "read")
        for (const { unit, node } of group) {
          const seen = reading.found.get(node);
          if (!seen) continue;
          try {
            if (record(unit, seen)) recorded.push(unit);
          } catch (error) {
            onFailure(unit, error);
          }
        }
      return { group, reading, recorded };
    }

    const first = await twoAtATime(groups, ask);
    // Only once: what fails alone goes apart, and the others come now.
    const { known, parts, division } = afterFirst(cycle, first);
    return { asked: [...known, ...(await twoAtATime(parts, ask))], division };
  };
}
