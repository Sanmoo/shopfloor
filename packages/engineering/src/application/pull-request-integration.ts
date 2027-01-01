import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { PullRequestIntegration } from "../api/pull-request-integration.ts";
import type { Integration } from "../api/types.ts";
import { begun, type Followed, noCycle, requestsFor } from "../domain/cycle.ts";
import type { OwnPullRequest } from "../domain/own-pull-request.ts";
import { readinessNow } from "../domain/situation.ts";
import type { Determine } from "./determine.ts";
import type { ChangeRepository, OwnPullRequestRepository, PublicationRepository } from "./ports.ts";
import type { ReadPullRequests } from "./read-pull-requests.ts";
import type { createSettle } from "./settle.ts";
import { twoAtATime } from "./two-at-a-time.ts";

const isRead = ({ linked }: OwnPullRequest) => linked !== null && !linked.merge?.outcome;

/** Where each pull request went, as it is on GitHub now. Nobody else reads the ones of the units that ended. */
export function createPullRequestIntegration(deps: {
  readonly changes: Pick<ChangeRepository, "read">;
  readonly publications: Pick<PublicationRepository, "readOfUnit">;
  readonly pullRequests: Pick<OwnPullRequestRepository, "read">;
  readonly settle: ReturnType<typeof createSettle>;
  readonly readPullRequests: ReadPullRequests;
  readonly determine: Pick<Determine, "seek">;
  readonly operatingCondition: OperatingCondition;
  /** The outcome of one could not be found out, because of a defect. */
  readonly onFailure: (unit: string, error: unknown) => void;
  readonly now: () => string;
  /** Of the module. */
  readonly stopping: AbortSignal;
}): PullRequestIntegration {
  const { changes, publications, pullRequests, settle, determine, stopping } = deps;

  function recordsOf(unit: string) {
    const change = changes.read(unit);
    if (change === undefined) throw new Error(`the unit ${unit} does not exist`);
    const isDamaged =
      publications.readOfUnit(unit) === "damaged" || pullRequests.read(unit) === "damaged";
    return change === "damaged" || isDamaged ? "damaged" : { change, own: settle(unit) };
  }

  /** The units whose pull request came. */
  async function readNow(all: readonly Followed[]): Promise<ReadonlySet<string>> {
    const { kind } = await deps.operatingCondition.check({ act: "observe" });
    if (kind === "withheld") return new Set();
    // Of no cycle: what fails whole is asked again in parts at once. They are few.
    const alone = begun(noCycle, deps.now());
    const requests = requestsFor(all, alone.apart, alone.startedAt);
    const { asked } = await deps.readPullRequests(requests, "on-demand", stopping, alone);
    const recorded = asked.flatMap((each) => each.recorded);
    await twoAtATime(recorded, async (unit) => {
      try {
        await determine.seek(unit, stopping);
      } catch (error) {
        deps.onFailure(unit, error);
      }
    });
    return new Set(recorded);
  }

  return {
    async read({ units }) {
      const all = units.flatMap((unit): Followed[] => {
        const records = recordsOf(unit);
        if (records === "damaged" || !isRead(records.own)) return [];
        const { node } = records.own.linked!;
        return [{ unit, node, repository: records.change.repository.toLowerCase() }];
      });
      const came = await readNow(all);
      // Again from the records: an older reading may have come first, and somebody else may have found out more.
      const integrationOf = (unit: string): Integration => {
        const records = recordsOf(unit);
        if (records === "damaged" || (isRead(records.own) && !came.has(unit)))
          return { kind: "inconclusive" };
        return readinessNow(records.own).integration;
      };
      return {
        kind: "read",
        units: units.map((unit) => ({ unit, integration: integrationOf(unit) })),
      };
    },
  };
}
