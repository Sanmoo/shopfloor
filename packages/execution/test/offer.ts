import type { Offer, Profile } from "@factory/definition/api/types";

/** The profile of the Definition that goes in the Release. */
export const profile: Profile = {
  name: "main",
  harness: "pi",
  provider: "claude-bridge",
  model: "claude-sonnet-5-6",
  reasoning: "high",
  credential: "claude-login",
};

/** What the agents of `sampleDefinition()` would use. The profiles are the ones of the queues, and `unused`. */
export function offerOf(
  builder: Profile,
  reviewer: Profile = builder,
  unused: readonly Profile[] = [],
): Offer {
  const profiles = [builder, reviewer, ...unused];
  return {
    profiles: Object.fromEntries(profiles.map((each) => [each.name, each])),
    queues: { builder: [builder], "spec-reviewer": [reviewer] },
  };
}
