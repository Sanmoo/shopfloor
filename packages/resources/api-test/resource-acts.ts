import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ResourceActs } from "../src/api/resource-acts.ts";

type Answer = Awaited<ReturnType<ResourceActs["verifyAgain"]>>;

/** The provider refused to end the sandbox three times, and it is read again only in half an hour. */
export type ResourceActsSetup = {
  /** Again over the same records, as after a restart. `cli`: without a Controller. */
  open: (mode: "controller" | "cli") => Promise<ResourceActs>;
  resource: string;
  /** Everything that is due now is done. */
  settle: () => Promise<void>;
  /** How many times the provider was asked about the sandbox, and to end it. */
  readings: () => number;
  sendings: () => number;
  /** The team ends it in the panel of the provider, and the Factory finds out. */
  end: () => Promise<void>;
  /** The Installation is restored from a copy: the commands of before do not count any more. */
  restore: () => void;
};

const command = { id: "1-c1", author: "ana" };
const accepted: Answer = { kind: "accepted" };

export const resourceActsContractTests = contractTests<ResourceActs, ResourceActsSetup>(
  "resource-acts",
  "provided",
  {
    verifyAgain: {
      accepted: {
        "one more reading, now, and no sending": async (setup) => {
          const { open, resource, settle, readings, sendings } = setup;
          const acts = await open("controller");
          const before = { readings: readings(), sendings: sendings() };
          const answer = await acts.verifyAgain({ command, resource });
          await settle();
          assert.equal(readings(), before.readings + 1);
          assert.equal(sendings(), before.sendings);
          return answer;
        },
        "without a Controller: the reading is made in the next start": async (setup) => {
          const { open, resource, settle, readings } = setup;
          const before = readings();
          const answer = await (await open("cli")).verifyAgain({ command, resource });
          await settle();
          assert.equal(readings(), before);
          await open("controller");
          await settle();
          assert.equal(readings(), before + 1);
          return answer;
        },
        "the same command twice at once, and again after a restart: one reading": async (setup) => {
          const { open, resource, settle, readings } = setup;
          const before = readings();
          const acts = await open("controller");
          const ask = () => acts.verifyAgain({ command, resource });
          assert.deepEqual(await Promise.all([ask(), ask()]), [accepted, accepted]);
          await settle();
          const answer = await (await open("controller")).verifyAgain({ command, resource });
          await settle();
          assert.equal(readings(), before + 1);
          return answer;
        },
        "the same answer to the same command, also when it is over": async (setup) => {
          const { open, resource, end, restore } = setup;
          const acts = await open("controller");
          await acts.verifyAgain({ command, resource });
          await end();
          restore();
          return await acts.verifyAgain({ command, resource });
        },
      },
      "already-settled": {
        "it is over": async ({ open, resource, end }) => {
          await end();
          return await (await open("controller")).verifyAgain({ command, resource });
        },
      },
      "unknown-resource": {
        "nobody created it": async ({ open }) =>
          await (await open("controller")).verifyAgain({ command, resource: "S9" }),
      },
      conflict: {
        "the command was of another one": async ({ open, resource, settle, readings }) => {
          const before = readings();
          const acts = await open("controller");
          await acts.verifyAgain({ command, resource: "S9" });
          const answer = await acts.verifyAgain({ command, resource });
          await settle();
          assert.equal(readings(), before);
          return answer;
        },
      },
      "stale-epoch": {
        "a command of before the restoration, also again": async (setup) => {
          const { open, resource, settle, readings, restore } = setup;
          const before = readings();
          const acts = await open("controller");
          restore();
          await acts.verifyAgain({ command, resource });
          const answer = await acts.verifyAgain({ command, resource });
          await settle();
          assert.equal(readings(), before);
          return answer;
        },
      },
    },
  },
);

/** `resources`: the ones that exist, and whether each one is over. `asked`: the ones that will be read again. */
export function resourceActsStandIn(): ResourceActs & {
  readonly resources: Map<string, "open" | "over">;
  readonly asked: string[];
  epoch: number;
} {
  const resources = new Map<string, "open" | "over">();
  const asked: string[] = [];
  const answers = new Map<string, { readonly resource: string; readonly answer: Answer }>();
  return {
    resources,
    asked,
    epoch: 1,
    async verifyAgain({ command: { id }, resource }) {
      const known = answers.get(id);
      if (known) return known.resource === resource ? known.answer : { kind: "conflict" };
      const answerNow = (): Answer => {
        if (Number.parseInt(id, 10) < this.epoch) return { kind: "stale-epoch" };
        const found = resources.get(resource);
        if (found === undefined) return { kind: "unknown-resource" };
        return { kind: found === "open" ? "accepted" : "already-settled" };
      };
      const answer = answerNow();
      answers.set(id, { resource, answer });
      if (answer.kind === "accepted") asked.push(resource);
      return answer;
    },
  };
}
