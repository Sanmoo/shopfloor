import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { PollingCadence } from "@factory/administration/api/polling-cadence";
import { begun, ceilingOf, concluded, nextCycle, requestsFor } from "../domain/cycle.ts";
import type { CycleRecords, OwnPullRequestRepository, PullRequestReadings } from "./ports.ts";
import type { ReadPullRequests } from "./read-pull-requests.ts";

const object = "github-cycle";

/** The cycles, which read the pull requests of the Factory. */
export function createObserve(deps: {
  readonly pullRequests: Pick<OwnPullRequestRepository, "followed">;
  readonly cycles: CycleRecords;
  readonly readings: Pick<PullRequestReadings, "cycleEnded">;
  readonly readPullRequests: ReadPullRequests;
  readonly operatingCondition: OperatingCondition;
  readonly pollingCadence: PollingCadence;
  readonly now: () => string;
}) {
  const {
    pullRequests,
    cycles,
    readings,
    readPullRequests,
    operatingCondition,
    pollingCadence,
    now,
  } = deps;

  async function cycle(signal: AbortSignal) {
    const all = pullRequests.followed();
    const startedAt = now();
    const current = begun(cycles.find(), startedAt);
    cycles.save(current);
    const requests = requestsFor(all, current.apart, startedAt);
    const { asked, division } = await readPullRequests(requests, "periodic", signal, current);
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

  /** When the next cycle begins. null: nobody configured the cadence, and there is none. */
  async function nextAt(): Promise<string | null> {
    const cadence = await pollingCadence.current();
    if (cadence.kind === "not-configured") return null;
    const instant = now();
    return nextCycle(cycles.find(), cadence.seconds, instant) ?? instant;
  }

  return {
    nextAt,
    isOf: (other: string) => other === object,
    objects: () => [object],
    plan: () => ({
      due: [{ name: "observe", mark: cycles.find().startedAt ?? "first", run: observe }],
    }),
  };
}
