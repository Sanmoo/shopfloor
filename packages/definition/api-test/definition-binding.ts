import { AsyncLocalStorage } from "node:async_hooks";
import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { Applied, DefinitionBinding } from "../src/api/definition-binding.ts";

export type DefinitionBindingSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<DefinitionBinding>;
  /** Two versions that are already kept. */
  versions: readonly [Applied, Applied];
  /** Asks for this version to be the applied one, from outside every `work`, and waits for it. */
  apply: (applied: Applied) => Promise<unknown>;
  /** The version applied now, without waiting for any `work`. */
  current: () => Promise<Applied["version"] | null>;
  /** Changes one byte of the kept copy of the applied version. */
  damage: () => Promise<unknown>;
};

export const definitionBindingContractTests = contractTests<
  DefinitionBinding,
  DefinitionBindingSetup
>("definition-binding", "provided", {
  whileApplied: {
    done: {
      "gives the applied version, and gives back what the work answered": async (setup) => {
        const binding = await setup.open();
        const [applied] = setup.versions;
        await setup.apply(applied);
        const answer = await binding.whileApplied(async (given) => given);
        assert.deepEqual(answer, { kind: "done", result: applied });
        return answer;
      },
      "one at a time, in order of arrival, also in the first reading": async (setup) => {
        await setup.open();
        await setup.apply(setup.versions[0]);
        const binding = await setup.open();
        const order: string[] = [];
        const gate = Promise.withResolvers<void>();
        const first = binding.whileApplied(async () => {
          await gate.promise;
          order.push("first");
        });
        const second = binding.whileApplied(async () => void order.push("second"));
        const third = binding.whileApplied(async () => void order.push("third"));
        gate.resolve();
        await Promise.all([second, third]);
        assert.deepEqual(order, ["first", "second", "third"]);
        return await first;
      },
      "another version, asked during the work, is only applied after it": async (setup) => {
        const { versions, apply, current } = setup;
        const binding = await setup.open();
        await apply(versions[0]);
        const started = Promise.withResolvers<void>();
        const asked = Promise.withResolvers<void>();
        const working = binding.whileApplied(async () => {
          started.resolve();
          await asked.promise;
          const seen = new Set<string | null>();
          // So many reads take longer than applying a version, which would be seen if nothing held it.
          for (let read = 0; read < 50; read += 1) seen.add(await current());
          return seen;
        });
        await started.promise;
        const applying = apply(versions[1]);
        const next = binding.whileApplied(async (given) => given);
        asked.resolve();
        const answer = await working;
        assert.deepEqual(answer, { kind: "done", result: new Set([versions[0].version]) });
        await applying;
        assert.deepEqual(await next, { kind: "done", result: versions[1] });
        return answer;
      },
      "a work that throws lets the next one in": async (setup) => {
        const binding = await setup.open();
        await setup.apply(setup.versions[0]);
        const broken = binding.whileApplied(async () => {
          throw new Error("broken");
        });
        const next = binding.whileApplied(async () => "next");
        assert.equal(await broken.catch((error: Error) => error.message), "broken");
        return await next;
      },
      "entering again from inside throws": async (setup) => {
        const binding = await setup.open();
        await setup.apply(setup.versions[0]);
        return await binding.whileApplied(async () => {
          const again = binding.whileApplied(async () => "again").catch((error: unknown) => error);
          assert.instanceOf(await again, Error);
        });
      },
    },
    "nothing-applied": {
      "a new Installation, and the work does not run": async ({ open }) =>
        await (await open()).whileApplied(async () => assert.fail("the work ran")),
      "a damaged copy, after a restart": async (setup) => {
        await setup.open();
        await setup.apply(setup.versions[0]);
        await setup.damage();
        const binding = await setup.open();
        return await binding.whileApplied(async () => assert.fail("the work ran"));
      },
    },
  },
});

/** `apply` stands for the act of the team: it waits in the same queue. null: nothing is applied. */
export function definitionBindingStandIn(): DefinitionBinding & {
  apply(applied: Applied | null): Promise<void>;
} {
  const inside = new AsyncLocalStorage<boolean>();
  let current: Applied | null = null;
  let last: Promise<unknown> = Promise.resolve();
  const enter = async <T>(work: () => Promise<T>): Promise<T> => {
    if (inside.getStore()) throw new Error("the applied version is already held by who asks");
    const mine = last.then(() => inside.run(true, work));
    last = mine.catch(() => undefined);
    return await mine;
  };
  return {
    whileApplied: (work) =>
      enter(async () =>
        current ? { kind: "done", result: await work(current) } : { kind: "nothing-applied" },
      ),
    apply: (applied) => enter(async () => void (current = applied)),
  };
}
