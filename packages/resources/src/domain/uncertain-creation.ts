import { beginEnding, passLook } from "./ending.ts";
import { isUncertain, type Resource } from "./resource.ts";

/** What a complete search, in the account where the creation went, says of it. */
export function settleCreation(
  resource: Resource,
  search: {
    /** When it began. What appeared later may not be in it. */
    readonly at: string;
    readonly instance: string | null;
    /** For how long an instance that exists may not appear in a search. */
    readonly windowMinutes: number;
    readonly isSlotInForce: boolean;
  },
): Resource {
  const { creation } = resource;
  if (creation === null || !isUncertain(resource)) return resource;
  const { at, instance, isSlotInForce } = search;
  if (instance !== null) {
    const reason = isSlotInForce ? "recovered" : "slot-unusable";
    return beginEnding({ ...resource, instance, waiting: null }, reason, at);
  }
  // The clock went back: the whole window counts again.
  if (creation.at > at) return passLook({ ...resource, creation: { ...creation, at } }, null, at);
  const minutes = Temporal.Instant.from(creation.at).until(at).total("minutes");
  if (minutes < search.windowMinutes) return passLook(resource, null, at);
  const outcome = isSlotInForce ? "provider-failure" : "slot-unusable";
  return { ...resource, looks: null, waiting: null, outcome };
}
