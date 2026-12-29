import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ModelQueue } from "../src/api/model-queue.ts";
import type { Named, Profile } from "../src/api/types.ts";

export type ModelQueueSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<ModelQueue>;
  /** Applies a version whose `builder` has only this profile. */
  apply: (profile: Profile) => Promise<unknown>;
  /** The same, with another comment and another skill than every version before it. */
  applyWithOtherText: (profile: Profile) => Promise<unknown>;
  /** Changes one byte of the kept copy of the applied version. */
  damage: () => Promise<unknown>;
};

const profile: Profile = {
  name: "sonnet",
  harness: "pi",
  provider: "claude-bridge",
  model: "claude-sonnet-5-6",
  reasoning: "high",
  credential: "claude-login",
};

async function offered(queue: ModelQueue) {
  const answer = await queue.current({ agent: "builder" });
  assert(answer.kind === "offered");
  return answer;
}

export const modelQueueContractTests = contractTests<ModelQueue, ModelQueueSetup>(
  "model-queue",
  "provided",
  {
    current: {
      offered: {
        "every field of the profile, also after a restart": async ({ open, apply }) => {
          const queue = await open();
          await apply(profile);
          const answer = await offered(queue);
          assert.deepEqual(answer.profiles, [profile]);
          assert.deepEqual(await offered(await open()), answer);
          return answer;
        },
        "the same `id` with another name, comment or skill": async (setup) => {
          const queue = await setup.open();
          await setup.apply(profile);
          const { id } = await offered(queue);
          const renamed = { ...profile, name: "writer" };
          await setup.applyWithOtherText(renamed);
          const answer = await offered(queue);
          assert.deepEqual(answer, { kind: "offered", id, profiles: [renamed] });
          return answer;
        },
        "another queue and another `id` when a field changes": async ({ open, apply }) => {
          const queue = await open();
          await apply(profile);
          const ids = new Set([(await offered(queue)).id]);
          // An Installation has only one harness.
          for (const field of ["provider", "model", "reasoning", "credential"] as const) {
            const other = { ...profile, [field]: field === "reasoning" ? "low" : "other" };
            await apply(other);
            const { id, profiles } = await offered(queue);
            assert.deepEqual(profiles, [other]);
            ids.add(id);
          }
          assert.equal(ids.size, 5);
          return await offered(queue);
        },
      },
      "agent-missing": {
        "the applied version does not have it": async ({ open, apply }) => {
          const queue = await open();
          await apply(profile);
          // An agent may have this name, and every object has it.
          return await queue.current({ agent: "constructor" });
        },
      },
      "nothing-applied": {
        "a new Installation": async ({ open }) =>
          await (await open()).current({ agent: "builder" }),
        "a damaged copy, after a restart": async ({ open, apply, damage }) => {
          await open();
          await apply(profile);
          await damage();
          return await (await open()).current({ agent: "builder" });
        },
      },
    },
  },
);

/** `queues`: the one of each agent. null: nothing is applied. */
export function modelQueueStandIn(): ModelQueue & { queues: Named<readonly Profile[]> | null } {
  return {
    queues: null,
    async current({ agent }) {
      if (this.queues === null) return { kind: "nothing-applied" };
      if (!Object.hasOwn(this.queues, agent)) return { kind: "agent-missing" };
      const profiles = this.queues[agent]!;
      const fields = profiles.map(({ harness, provider, model, reasoning, credential }) => [
        harness,
        provider,
        model,
        reasoning,
        credential,
      ]);
      return { kind: "offered", id: JSON.stringify(fields), profiles };
    },
  };
}
