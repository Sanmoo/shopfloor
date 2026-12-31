import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type {
  IntegratedPullRequest,
  ObservedIntegration,
} from "../src/api/observed-integration.ts";

/** `branch`: where the pull request went, or null when it is the target. */
type Integration = IntegratedPullRequest & { readonly branch: string | null };

/** A Work that goes on, with a pull request that nobody said to be integrated. */
export type ObservedIntegrationSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<ObservedIntegration>;
  pullRequest: IntegratedPullRequest;
  /** The Work is canceled, and it is over. Recorded when it answers. */
  cancel: () => Promise<void>;
  /** The integrations that the module recorded, once for each time that it took one as new. */
  recorded: () => readonly Integration[];
};

const elsewhere = "release/2.x";
const events = {
  integrated: {
    tell: (to: ObservedIntegration, { pullRequest }: ObservedIntegrationSetup) =>
      to.integrated(pullRequest),
    branch: null,
  },
  integratedElsewhere: {
    tell: (to: ObservedIntegration, { pullRequest }: ObservedIntegrationSetup) =>
      to.integratedElsewhere({ ...pullRequest, branch: elsewhere }),
    branch: elsewhere,
  },
} as const;

const casesOf = ({ tell, branch }: (typeof events)[keyof typeof events]) => ({
  recorded: {
    "it is recorded before the answer, and stays after a restart": async (
      setup: ObservedIntegrationSetup,
    ) => {
      const { open, recorded, pullRequest } = setup;
      const integration = await open();
      assert.deepEqual(recorded(), []);
      const answer = await tell(integration, setup);
      assert.deepEqual(recorded(), [{ ...pullRequest, branch }]);
      await open();
      assert.deepEqual(recorded(), [{ ...pullRequest, branch }]);
      return answer;
    },
    "once more, also after a restart, changes nothing": async (setup: ObservedIntegrationSetup) => {
      const integration = await setup.open();
      await tell(integration, setup);
      await tell(integration, setup);
      const answer = await tell(await setup.open(), setup);
      assert.deepEqual(setup.recorded(), [{ ...setup.pullRequest, branch }]);
      return answer;
    },
    "a Work that was canceled": async (setup: ObservedIntegrationSetup) => {
      const integration = await setup.open();
      await setup.cancel();
      const answer = await tell(integration, setup);
      assert.deepEqual(setup.recorded(), [{ ...setup.pullRequest, branch }]);
      return answer;
    },
  },
});

export const observedIntegrationContractTests = contractTests<
  ObservedIntegration,
  ObservedIntegrationSetup
>("observed-integration", "inverted", {
  integrated: casesOf(events.integrated),
  integratedElsewhere: casesOf(events.integratedElsewhere),
});

export type ObservedIntegrationControls = {
  /** The events that got an answer, in order, also the repeated ones. */
  readonly received: Integration[];
  /** How many of the next calls throw. */
  failures: number;
};

export function observedIntegrationStandIn(): ObservedIntegration & ObservedIntegrationControls {
  async function receive(event: Integration) {
    if (standIn.failures > 0) {
      standIn.failures -= 1;
      throw new Error("the integration was not recorded");
    }
    standIn.received.push(event);
    return { kind: "recorded" } as const;
  }
  const standIn: ObservedIntegration & ObservedIntegrationControls = {
    received: [],
    failures: 0,
    integrated: (fact) => receive({ ...fact, branch: null }),
    integratedElsewhere: receive,
  };
  return standIn;
}
