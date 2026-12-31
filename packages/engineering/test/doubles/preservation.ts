import type { SandboxPreservation } from "@factory/resources/api/sandbox-preservation";
import { sandboxPreservationStandIn } from "@factory/resources/api-test/sandbox-preservation";
import type { sandboxSituationStandIn } from "@factory/resources/api-test/sandbox-situation";
import { reach, type Writes } from "./writes.ts";

/** What Resources knows. `told`: every call, in order. */
export type PreservationState = {
  readonly told: string[];
  readonly standIn: ReturnType<typeof sandboxPreservationStandIn>;
};
export const newPreservation = (): PreservationState => ({
  told: [],
  standIn: sandboxPreservationStandIn(),
});

/** As the real one, it only takes a sandbox that exists. */
export function preservationInMemory(
  { situations }: ReturnType<typeof sandboxSituationStandIn>,
  { told, standIn }: PreservationState,
  writes: Writes,
): SandboxPreservation {
  async function tell<Answer>(
    act: string,
    { resource, episode }: { readonly resource: string; readonly episode?: string },
    work: () => Promise<Answer>,
  ): Promise<Answer> {
    reach(writes);
    if (!situations.has(resource)) throw new Error(`${resource} never existed`);
    const answer = await work();
    told.push([act, resource, episode].filter(Boolean).join(" "));
    writes.done += 1;
    return answer;
  }
  return {
    release: (request) => tell("release", request, () => standIn.release(request)),
    openEpisode: (request) => tell("openEpisode", request, () => standIn.openEpisode(request)),
    closeEpisode: (request) => tell("closeEpisode", request, () => standIn.closeEpisode(request)),
  };
}
