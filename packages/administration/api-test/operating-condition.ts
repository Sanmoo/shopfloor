import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { Act, OperatingCondition } from "../src/api/operating-condition.ts";

export type OperatingConditionSetup = {
  /** Again over the same records, as after a restart in this mode. */
  open: (mode: "controller" | "cli") => Promise<OperatingCondition>;
  /** The Installation begins to stop. */
  stop: () => Promise<void>;
  /** Every module confirms the stop, and the process is about to end. */
  confirm: () => Promise<void>;
};

const inStop: Readonly<Record<Act, "allowed" | "withheld">> = {
  observe: "withheld",
  accept: "withheld",
  finish: "withheld",
  start: "withheld",
  effect: "withheld",
  notify: "withheld",
  cease: "allowed",
  preserve: "allowed",
  reconcile: "withheld",
  clean: "withheld",
  "apply-definition": "withheld",
};
const all = Object.keys(inStop) as Act[];
const allowed = all.filter((act) => inStop[act] === "allowed");
const withheld = all.filter((act) => inStop[act] === "withheld");

/** All of them get the same answer. */
async function checkAll(condition: OperatingCondition, acts: readonly Act[], kind: string) {
  const answers = await Promise.all(acts.map((act) => condition.check({ act })));
  for (const [index, answer] of answers.entries()) assert.equal(answer.kind, kind, acts[index]);
  return answers[0]!;
}

export const operatingConditionContractTests = contractTests<
  OperatingCondition,
  OperatingConditionSetup
>("operating-condition", "provided", {
  check: {
    allowed: {
      "every act, without a stop": async ({ open }) =>
        await checkAll(await open("controller"), all, "allowed"),
      "in a stop, to cease and to preserve": async ({ open, stop }) => {
        const condition = await open("controller");
        await stop();
        return await checkAll(condition, allowed, "allowed");
      },
      "every act again, when the Controller starts again": async ({ open, stop }) => {
        await open("controller");
        await stop();
        return await checkAll(await open("controller"), all, "allowed");
      },
      "every act for the CLI, with what was left of a stop": async ({ open, stop }) => {
        await open("controller");
        await stop();
        return await checkAll(await open("cli"), all, "allowed");
      },
    },
    withheld: {
      "in a stop, the other nine, at once": async ({ open, stop }) => {
        const condition = await open("controller");
        await stop();
        return await checkAll(condition, withheld, "withheld");
      },
      "the same, after every module confirmed": async ({ open, stop, confirm }) => {
        const condition = await open("controller");
        await stop();
        await confirm();
        return await checkAll(condition, withheld, "withheld");
      },
    },
  },
});

export function operatingConditionStandIn(): OperatingCondition & { isStopping: boolean } {
  return {
    isStopping: false,
    async check({ act }) {
      return { kind: this.isStopping ? inStop[act] : "allowed" };
    },
  };
}
