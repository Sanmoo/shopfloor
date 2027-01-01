import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { PollingCadence } from "@factory/administration/api/polling-cadence";
import {
  afterFirst,
  type Asked,
  begun,
  ceilingOf,
  concluded,
  type Followed,
  nextCycle,
  requestsFor,
} from "../domain/cycle.ts";
import { observed, type Sighting } from "../domain/own-pull-request.ts";
import type { CycleRecords, OwnPullRequestRepository, PullRequestReadings } from "./ports.ts";

const object = "github-cycle";
/** How many requests wait for GitHub at the same time. */
const atOnce = 2;

/** One cycle: reads the pull requests of the Factory, and records what each one shows. It decides nothing with it. */
export function createObserve(deps: {
  readonly pullRequests: Pick<OwnPullRequestRepository, "find" | "save" | "followed">;
  readonly cycles: CycleRecords;
  readonly readings: PullRequestReadings;
  readonly operatingCondition: OperatingCondition;
  readonly pollingCadence: PollingCadence;
  /** One could not be recorded, and the others were. */
  readonly onFailure: (unit: string, error: unknown) => void;
  readonly now: () => string;
}) {
  const { pullRequests, cycles, readings, operatingCondition, pollingCadence, now } = deps;

  /** Reads it again: a publication may have changed it while GitHub answered. */
  function record(unit: string, seen: Sighting): void {
    const own = pullRequests.find(unit)!;
    const linked = observed(own.linked!, seen, now());
    if (linked !== own.linked) pullRequests.save(unit, { ...own, linked });
  }

  async function ask(group: readonly Followed[], signal: AbortSignal): Promise<Asked> {
    const nodes = group.map(({ node }) => node);
    const reading = await readings.read(nodes, signal);
    if (reading.kind === "read")
      for (const { unit, node } of group) {
        const seen = reading.found.get(node);
        try {
          if (seen) record(unit, seen);
        } catch (error) {
          deps.onFailure(unit, error);
        }
      }
    return { group, reading };
  }

  async function askAll(groups: readonly (readonly Followed[])[], signal: AbortSignal) {
    const waiting = [...groups];
    const asked: Asked[] = [];
    async function askInTurn() {
      for (let group = waiting.shift(); group; group = waiting.shift())
        asked.push(await ask(group, signal));
    }
    await Promise.all(Array.from({ length: atOnce }, askInTurn));
    return asked;
  }

  async function cycle(signal: AbortSignal) {
    const all = pullRequests.followed();
    const startedAt = now();
    const current = begun(cycles.find(), startedAt);
    cycles.save(current);
    const first = await askAll(requestsFor(all, current.apart, startedAt), signal);
    // Only once: what fails alone goes apart, and the others come now.
    const { known, parts, division } = afterFirst(current, first);
    const asked = [...known, ...(await askAll(parts, signal))];
    // What a stop cut is not a failure. What came before it is recorded.
    if (signal.aborted) return;
    cycles.save(concluded({ ...current, division }, all, asked));
    readings.cycleEnded({ startedAt, endedAt: now(), hourlyCeiling: ceilingOf(all) });
  }

  async function observe(signal: AbortSignal): Promise<{ waitSeconds: number } | undefined> {
    if (pullRequests.followed().length === 0) return { waitSeconds: 60 };
    const { kind } = await operatingCondition.check({ act: "observe" });
    if (kind === "withheld") return { waitSeconds: 60 };
    const cadence = await pollingCadence.current();
    if (cadence.kind === "not-configured") return { waitSeconds: 60 };
    const instant = now();
    const next = nextCycle(cycles.find(), cadence.seconds, instant);
    if (next !== null) {
      const missing = Temporal.Instant.from(instant).until(next).total("seconds");
      // Not all of it at once: this wait stops while the machine sleeps.
      return { waitSeconds: Math.min(60, missing) };
    }
    await cycle(signal);
    return undefined;
  }

  return {
    isOf: (other: string) => other === object,
    objects: () => [object],
    plan: () => ({
      due: [{ name: "observe", mark: cycles.find().startedAt ?? "first", run: observe }],
    }),
  };
}
