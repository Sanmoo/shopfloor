import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { SandboxSituation, Situation } from "../src/api/sandbox-situation.ts";

/** The sandbox `resource` was offered. */
export type SandboxSituationSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<SandboxSituation>;
  resource: string;
  /** The clock moves, and everything that becomes due meanwhile is done. */
  pass: (seconds: number) => Promise<void>;
  /** It disappears from the provider, and the Factory did not ask for it. */
  remove: () => void;
  /** The Factory ends it. */
  end: () => Promise<void>;
  /** From now on, nobody finds out in the provider whether it runs. */
  trouble: (trouble: "it fails" | "it never answers" | "the key is of another account") => void;
  /** What was wrong is not any more. */
  mend: () => void;
};

type Answer = Promise<Situation>;

async function verifyWith(
  { open, resource, trouble }: SandboxSituationSetup,
  what: Parameters<SandboxSituationSetup["trouble"]>[0],
): Answer {
  const situation = await open();
  trouble(what);
  return await situation.verify({ resource });
}

export const sandboxSituationContractTests = contractTests<SandboxSituation, SandboxSituationSetup>(
  "sandbox-situation",
  "provided",
  {
    read: {
      alive: {
        "it was offered": async ({ open, resource }) => await (await open()).read({ resource }),
      },
      verifying: {
        "the reading failed": async (setup) => {
          await verifyWith(setup, "it fails");
          return await (await setup.open()).read({ resource: setup.resource });
        },
      },
      ceased: {
        "the Factory ended it": async ({ open, resource, end, pass }) => {
          const situation = await open();
          await end();
          await pass(60);
          return await situation.read({ resource });
        },
        "it is gone, also after a restart": async ({ open, resource, remove }) => {
          const situation = await open();
          remove();
          await situation.verify({ resource });
          assert.deepEqual(await situation.read({ resource }), { kind: "ceased" });
          return await (await open()).read({ resource });
        },
      },
    },
    verify: {
      alive: {
        "it runs, and again": async ({ open, resource }) => {
          const situation = await open();
          assert.deepEqual(await situation.verify({ resource }), { kind: "alive" });
          return await situation.verify({ resource });
        },
      },
      verifying: {
        "the reading fails": (setup) => verifyWith(setup, "it fails"),
        "the key is of another account, to which it does not exist": (setup) =>
          verifyWith(setup, "the key is of another account"),
        "the provider never answers: it says so in 30 seconds": async (setup) => {
          const { open, resource, trouble, pass } = setup;
          const situation = await open();
          trouble("it never answers");
          const answer = situation.verify({ resource });
          await pass(30);
          return await answer;
        },
      },
      ceased: {
        "it is gone": async ({ open, resource, remove }) => {
          const situation = await open();
          remove();
          return await situation.verify({ resource });
        },
        "it was not known in time, and the Factory found out alone": async (setup) => {
          const { resource, remove, mend, pass } = setup;
          assert.deepEqual(await verifyWith(setup, "it fails"), { kind: "verifying" });
          remove();
          mend();
          await pass(60);
          const situation = await setup.open();
          assert.deepEqual(await situation.read({ resource }), { kind: "ceased" });
          return await situation.verify({ resource });
        },
      },
    },
  },
);

/** `situations`: the one of each sandbox. To ask about another one throws. */
export type SandboxSituationControls = { readonly situations: Map<string, Situation> };

export function sandboxSituationStandIn(): SandboxSituation & SandboxSituationControls {
  const situations: SandboxSituationControls["situations"] = new Map();
  async function read({ resource }: { readonly resource: string }) {
    const situation = situations.get(resource);
    if (situation === undefined) throw new Error(`there was never a sandbox ${resource}`);
    return situation;
  }
  return { situations, read, verify: read };
}
