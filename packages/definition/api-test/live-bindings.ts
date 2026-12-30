import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { LiveBindings } from "../src/api/live-bindings.ts";
import type { DefinitionVersion } from "../src/api/types.ts";

export type LiveBindingsSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<LiveBindings>;
  /** Two versions that may be bound. */
  versions: readonly [DefinitionVersion, DefinitionVersion];
  /** Begins a unit with this version, and answers its name in `uses`. */
  bind: (version: DefinitionVersion) => Promise<string>;
  /** From then on, the unit waits for something. */
  wait: (use: string) => Promise<void>;
  /** The team interrupts the unit. */
  interrupt: (use: string) => Promise<void>;
  end: (use: string) => Promise<void>;
};

export const liveBindingsContractTests = contractTests<LiveBindings, LiveBindingsSetup>(
  "live-bindings",
  "inverted",
  {
    current: {
      read: {
        "no binding": async ({ open }) => {
          const answer = await (await open()).current();
          assert.deepEqual(answer.bindings, []);
          return answer;
        },
        "a new binding appears and changes the revision": async ({ open, versions, bind }) => {
          const live = await open();
          const revisions = [(await live.current()).revision];
          const first = await bind(versions[0]);
          revisions.push((await live.current()).revision);
          const second = await bind(versions[1]);
          const answer = await live.current();
          assert.sameDeepMembers(
            [...answer.bindings],
            [
              { version: versions[0], uses: [first] },
              { version: versions[1], uses: [second] },
            ],
          );
          assert.lengthOf(new Set([...revisions, answer.revision]), 3);
          return answer;
        },
        "two uses of a version come together, and are two revisions": async (setup) => {
          const live = await setup.open();
          const [version] = setup.versions;
          const uses = [await setup.bind(version)];
          const { revision } = await live.current();
          uses.push(await setup.bind(version));
          const answer = await live.current();
          assert.lengthOf(answer.bindings, 1);
          assert.equal(answer.bindings[0]!.version, version);
          assert.sameMembers([...answer.bindings[0]!.uses], uses);
          assert.notEqual(answer.revision, revision);
          return answer;
        },
        "a unit that waits or was interrupted is still there": async (setup) => {
          const live = await setup.open();
          const [waiting, interrupted] = setup.versions;
          const uses = [await setup.bind(waiting), await setup.bind(interrupted)] as const;
          await setup.wait(uses[0]);
          await setup.interrupt(uses[1]);
          const answer = await live.current();
          assert.sameDeepMembers(
            [...answer.bindings],
            [
              { version: waiting, uses: [uses[0]] },
              { version: interrupted, uses: [uses[1]] },
            ],
          );
          return answer;
        },
        "a unit that ended leaves, and the revision stays": async (setup) => {
          const live = await setup.open();
          const use = await setup.bind(setup.versions[0]);
          const { revision } = await live.current();
          await setup.end(use);
          const answer = await live.current();
          assert.deepEqual(answer, { kind: "read", revision, bindings: [] });
          return answer;
        },
        "the same after a restart": async ({ open, versions, bind }) => {
          const live = await open();
          await bind(versions[0]);
          const before = await live.current();
          const answer = await (await open()).current();
          assert.deepEqual(answer, before);
          return answer;
        },
      },
    },
  },
);

/** `use`: the name of the unit, as `acme/app#41 (w1)`. A unit stays until `end`, also if it waits or stops. */
export function liveBindingsStandIn(): LiveBindings & {
  bind(use: string, version: DefinitionVersion): void;
  end(use: string): void;
} {
  const bound = new Map<string, DefinitionVersion>();
  let revision = 0;
  return {
    bind(use, version) {
      bound.set(use, version);
      revision += 1;
    },
    end: (use) => void bound.delete(use),
    async current() {
      const uses = Map.groupBy(bound.keys(), (use) => bound.get(use)!);
      const bindings = [...uses].map(([version, names]) => ({ version, uses: names }));
      return { kind: "read", revision: String(revision), bindings };
    },
  };
}
