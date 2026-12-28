import { AsyncLocalStorage } from "node:async_hooks";
import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ConfigurationHold } from "../src/api/configuration-hold.ts";

export type ConfigurationHoldSetup = {
  hold: ConfigurationHold;
  /** Asks for one more revision, from outside every `work`, and waits for it. */
  revise: () => Promise<unknown>;
  /** How many revisions there are. As `revise`, it reads `config.yaml` first, and so it is not faster. */
  revisions: () => Promise<number>;
};

export const configurationHoldContractTests = contractTests<
  ConfigurationHold,
  ConfigurationHoldSetup
>("configuration-hold", "provided", {
  whileUnchanged: {
    done: {
      "gives back what the work answered": async ({ hold }) => {
        const answer = await hold.whileUnchanged(async () => ["kept"]);
        assert.deepEqual(answer, { kind: "done", result: ["kept"] });
        return answer;
      },
      "one at a time, in order of arrival": async ({ hold }) => {
        const order: string[] = [];
        const gate = Promise.withResolvers<void>();
        const first = hold.whileUnchanged(async () => {
          await gate.promise;
          order.push("first");
        });
        const second = hold.whileUnchanged(async () => void order.push("second"));
        const third = hold.whileUnchanged(async () => void order.push("third"));
        gate.resolve();
        await Promise.all([second, third]);
        assert.deepEqual(order, ["first", "second", "third"]);
        return await first;
      },
      "a revision asked during the work only holds after it": async (setup) => {
        const { hold, revise, revisions } = setup;
        const working = hold.whileUnchanged(async () => {
          const seen: number[] = [];
          // So many reads take longer than one revision, which would be seen if nothing held it.
          for (let read = 0; read < 50; read += 1) seen.push(await revisions());
          return new Set(seen);
        });
        const revising = revise();
        const answer = await working;
        assert.deepEqual(answer.result, new Set([0]));
        await revising;
        assert.equal(await revisions(), 1);
        return answer;
      },
      "a work that throws lets the next one in": async ({ hold }) => {
        const broken = hold.whileUnchanged(async () => {
          throw new Error("broken");
        });
        const next = hold.whileUnchanged(async () => "next");
        assert.equal(await broken.catch((error: Error) => error.message), "broken");
        return await next;
      },
      "entering again from inside throws": async ({ hold }) =>
        await hold.whileUnchanged(async () => {
          const again = hold.whileUnchanged(async () => "again").catch((error: unknown) => error);
          assert.instanceOf(await again, Error);
        }),
    },
  },
});

/** `change` stands for an `apply`: it waits in the same queue, and then calls `work`. */
export function configurationHoldStandIn(): ConfigurationHold & {
  change(work: () => void): Promise<void>;
} {
  const inside = new AsyncLocalStorage<boolean>();
  let last: Promise<unknown> = Promise.resolve();
  const enter = async <T>(work: () => Promise<T>): Promise<T> => {
    if (inside.getStore()) throw new Error("the Configuration is already held by who asks");
    const mine = last.then(() => inside.run(true, work));
    last = mine.catch(() => undefined);
    return await mine;
  };
  return {
    whileUnchanged: async (work) => ({ kind: "done", result: await enter(work) }),
    change: (work) => enter(async () => work()),
  };
}
