import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ControllerState, InstallationView } from "../src/api/installation-view.ts";

type Viewed = Awaited<ReturnType<InstallationView["view"]>>;

export type InstallationViewSetup = {
  /** A Controller of the Release 0.1.0 starts at 10:00 of 2026-12-24, and goes until this moment.
   *  `stopping`: at 22:00 it is asked to stop, `execution` cannot be told yet, and `resources` says that S3 has not ended.
   *  `confirmed`: at 22:05 both of them confirm. */
  run: (until: "running" | "stopping" | "confirmed") => Promise<InstallationView>;
  /** What the CLI sees over the same records, without a Controller. */
  cli: () => Promise<InstallationView>;
  /** The team closes the records, at 23:00. */
  close: () => Promise<void>;
};

async function viewed(
  view: InstallationView,
  controller: ControllerState,
  closedAt: string | null = null,
): Promise<Viewed> {
  const answer = await view.view();
  assert.deepEqual(answer, { kind: "read", release: "0.1.0", controller, closedAt });
  return answer;
}

/** Without a Controller, after one that went until this moment. */
async function ended(
  { run, cli }: InstallationViewSetup,
  until: Parameters<InstallationViewSetup["run"]>[0],
  end: "confirmed" | "crash",
  at: string | null,
): Promise<Viewed> {
  await run(until);
  return await viewed(await cli(), { state: "stopped", end, at });
}

export const installationViewContractTests = contractTests<InstallationView, InstallationViewSetup>(
  "installation-view",
  "provided",
  {
    view: {
      read: {
        running: async ({ run }) =>
          await viewed(await run("running"), {
            state: "running",
            since: "2026-12-24T10:00:00.000Z",
          }),
        "stopping, with who did not confirm": async ({ run }) =>
          await viewed(await run("stopping"), {
            state: "stopping",
            since: "2026-12-24T22:00:00.000Z",
            waiting: [
              { participant: "execution", answer: "not-asked", items: [], reason: null },
              {
                participant: "resources",
                answer: "pending",
                items: [{ subject: "Sandbox S3", cause: "não terminou", action: "espere" }],
                reason: null,
              },
            ],
          }),
        "stopping, until the end of the process": async ({ run }) =>
          await viewed(await run("confirmed"), {
            state: "stopping",
            since: "2026-12-24T22:00:00.000Z",
            waiting: [],
          }),
        "it never started": async ({ cli }) =>
          await viewed(await cli(), { state: "stopped", end: null, at: null }),
        "after a stop that was confirmed": (setup) =>
          ended(setup, "confirmed", "confirmed", "2026-12-24T22:05:00.000Z"),
        "after a crash": (setup) => ended(setup, "running", "crash", null),
        "after a crash in the middle of a stop": (setup) => ended(setup, "stopping", "crash", null),
        "with the records closed": async ({ cli, close }) => {
          await close();
          const never = { state: "stopped", end: null, at: null } as const;
          return await viewed(await cli(), never, "2026-12-24T23:00:00.000Z");
        },
      },
    },
  },
);

/** `controller` and `closedAt`: what it shows from now on. */
export function installationViewStandIn(): InstallationView & {
  controller: ControllerState;
  closedAt: string | null;
} {
  return {
    controller: { state: "stopped", end: null, at: null },
    closedAt: null,
    async view() {
      const { controller, closedAt } = this;
      return { kind: "read", release: "0.1.0", controller, closedAt };
    },
  };
}
