import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ExecutionFailures } from "../src/api/execution-failures.ts";

type Listed = Awaited<ReturnType<ExecutionFailures["list"]>>;
type Kept = Omit<Listed, "kind">;

export type ExecutionFailuresSetup = {
  /** At 10:00 of 2026-12-30. */
  failures: ExecutionFailures;
  /** The run `r1`, of the unit `u1`, asks for a slot, and who hears it breaks, with `Error: broken`. */
  fail: () => Promise<void>;
  /** The same event goes through, one second later. */
  goOn: () => Promise<void>;
  /** An agent of `r1` is asked to stop now, and does not. Answers its invocation. */
  askToStop: () => Promise<string>;
  /** The time passes. */
  wait: (seconds: number) => Promise<void>;
  /** The record of `r1` is damaged. */
  damage: () => Promise<void>;
};

const nothing: Kept = { failures: [], unconfirmed: [], unreadable: [] };
async function listed(
  { failures }: ExecutionFailuresSetup,
  expected: Partial<Kept> = {},
): Promise<Listed> {
  const answer = await failures.list();
  assert.deepEqual(answer, { kind: "read", ...nothing, ...expected });
  return answer;
}

export const executionFailuresContractTests = contractTests<
  ExecutionFailures,
  ExecutionFailuresSetup
>("execution-failures", "provided", {
  list: {
    read: {
      "nothing failed": (setup) => listed(setup),
      "an event that nobody hears, until it goes through": async (setup) => {
        await setup.fail();
        const answer = await listed(setup, {
          failures: [
            {
              object: "events/r1/steering",
              operation: "deliver",
              times: 1,
              firstAt: "2026-12-30T10:00:00.000Z",
              nextAt: "2026-12-30T10:00:01.000Z",
              message: "Error: broken",
              exhausted: false,
            },
          ],
        });
        await setup.goOn();
        await listed(setup);
        return answer;
      },
      "an agent that did not prove its end: not yet at 9 minutes and 59 seconds, and at 10": async (
        setup,
      ) => {
        const invocation = await setup.askToStop();
        await setup.wait(599);
        await listed(setup);
        await setup.wait(1);
        const text =
          "Um processo de agente não comprovou a parada. Encerre o processo na máquina, ou reinicie a máquina. Depois, deixe o Controlador rodando: é ele que confere.";
        const since = "2026-12-30T10:00:00.000Z";
        return await listed(setup, { unconfirmed: [{ invocation, unit: "u1", since, text }] });
      },
      "a damaged record": async (setup) => {
        await setup.damage();
        return await listed(setup, { unreadable: [{ run: "r1", unit: "u1" }] });
      },
    },
  },
});

/** `kept`: what it lists from now on. */
export function executionFailuresStandIn(): ExecutionFailures & { kept: Kept } {
  return {
    kept: nothing,
    async list() {
      return { kind: "read", ...this.kept };
    },
  };
}
