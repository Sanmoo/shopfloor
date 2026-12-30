import type { ResourceView } from "../api/owner-resources.ts";
import type { Reason } from "../api/types.ts";
import { holding } from "./ending.ts";
import { reasonOfStep } from "./preparation.ts";
import { reasonOf } from "./reason.ts";
import { isOpen, isUncertain, type Resource } from "./resource.ts";

function stateOf({ instance, ending, cessation, outcome }: Resource) {
  if (outcome !== null) return cessation ?? "not-created";
  if (ending !== null) return "ending";
  return instance === null ? "requested" : "active";
}

/** What a sandbox misses, for who waits for it or for its slot. */
export function missingOf(resource: Resource): readonly Reason[] {
  const { provider, waiting, auxiliary, isReady, ending } = resource;
  if (!isOpen(resource)) return holding(resource);
  const hindrance = waiting === null ? [] : [reasonOf(waiting, provider)];
  if (isUncertain(resource) || ending !== null) return [...holding(resource), ...hindrance];
  // Nobody works in an auxiliary one, nor in one that did not open yet.
  if (auxiliary !== null) return [reasonOf(reasonOfStep[auxiliary]), ...hindrance];
  if (!isReady) return hindrance.length > 0 ? hindrance : [reasonOf("creating")];
  return [...holding(resource), ...hindrance];
}

export function viewOf(resource: Resource): ResourceView {
  const state = stateOf(resource);
  return {
    resource: resource.id,
    provider: resource.provider,
    state,
    // What was never created has nothing to protect.
    openProtections: state === "not-created" ? [] : resource.openProtections,
    waiting: missingOf(resource),
  };
}
