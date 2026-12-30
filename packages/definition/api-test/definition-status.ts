import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { DefinitionStatus } from "../src/api/definition-status.ts";
import type { DefinitionVersion } from "../src/api/types.ts";

type Status = Awaited<ReturnType<DefinitionStatus["status"]>>;
type Entry = Awaited<ReturnType<DefinitionStatus["history"]>>["entries"][number];

/** Each act happens at another time. */
export type DefinitionStatusSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<DefinitionStatus>;
  /** Makes it the applied one, and answers how. */
  apply: (
    version: DefinitionVersion,
  ) => Promise<Pick<Entry, "configurationRevision" | "author" | "recordedAt">>;
  /** Changes one byte of the kept copy of the applied version. */
  damage: () => Promise<unknown>;
  /** Of the applied version. */
  repair: () => Promise<unknown>;
  /** Reads the source, and answers what was found. */
  readSource: () => Promise<{
    readonly source: string;
    readonly commit: string;
    readonly at: string;
  }>;
  /** The same, and it fails. */
  failToRead: () => Promise<{ readonly problem: string; readonly at: string }>;
};

const [c1, c2] = ["1".repeat(40), "2".repeat(40)] as const;
const first: DefinitionVersion = `acme/factory-definition@${c1}`;
const second: DefinitionVersion = `acme/factory-definition@${c2}`;

export const definitionStatusContractTests = contractTests<DefinitionStatus, DefinitionStatusSetup>(
  "definition-status",
  "provided",
  {
    status: {
      read: {
        "a new Installation": async ({ open }) => {
          const answer = await (await open()).status();
          assert.deepEqual(answer, { kind: "read", applied: null, source: null });
          return answer;
        },
        "the last one that was applied, also after a restart": async ({ open, apply }) => {
          const status = await open();
          await apply(first);
          const { recordedAt: appliedAt, author } = await apply(second);
          const expected = { version: second, commit: c2, appliedAt, author, intact: true };
          assert.deepEqual((await status.status()).applied, expected);
          const answer = await (await open()).status();
          assert.deepEqual(answer.applied, expected);
          return answer;
        },
        "a damaged copy, without a restart, until it is repaired": async (setup) => {
          const status = await setup.open();
          await setup.apply(first);
          const { applied } = await status.status();
          await setup.damage();
          const answer = await status.status();
          assert.deepEqual(answer.applied, { ...applied, intact: false });
          await setup.repair();
          assert.deepEqual((await status.status()).applied, applied);
          return answer;
        },
        "a reading of the source that fails keeps when the last one worked": async (setup) => {
          const status = await setup.open();
          const { source, commit, at } = await setup.readSource();
          const read = { source, commit, triedAt: at, problem: null, lastReadAt: at };
          assert.deepEqual((await status.status()).source, read);
          const failure = await setup.failToRead();
          const answer = await status.status();
          const { problem, at: triedAt } = failure;
          assert.deepEqual(answer.source, { ...read, commit: null, triedAt, problem });
          return answer;
        },
      },
    },
    history: {
      read: {
        "newest first, at most the limit": async ({ open, apply }) => {
          const status = await open();
          assert.deepEqual(await status.history({ limit: 3 }), { kind: "read", entries: [] });
          const [one, two, three] = [await apply(first), await apply(second), await apply(first)];
          const newest = [
            { ...three, number: 3, version: first, previous: second },
            { ...two, number: 2, version: second, previous: first },
          ];
          assert.deepEqual((await status.history({ limit: 2 })).entries, newest);
          const answer = await (await open()).history({ limit: 3 });
          const oldest = { ...one, number: 1, version: first, previous: null };
          assert.deepEqual(answer.entries, [...newest, oldest]);
          return answer;
        },
        "a repair adds no line": async ({ open, apply, damage, repair }) => {
          const status = await open();
          await apply(first);
          const before = await status.history({ limit: 2 });
          await damage();
          await repair();
          const answer = await status.history({ limit: 2 });
          assert.deepEqual(answer, before);
          assert.lengthOf(answer.entries, 1);
          return answer;
        },
      },
    },
  },
);

/** `applied`, `source` and `entries`: what is read from now on. `entries`: newest first. */
export function definitionStatusStandIn(): DefinitionStatus & {
  applied: Status["applied"];
  source: Status["source"];
  entries: readonly Entry[];
} {
  return {
    applied: null,
    source: null,
    entries: [],
    async status() {
      return { kind: "read", applied: this.applied, source: this.source };
    },
    async history({ limit }) {
      return { kind: "read", entries: this.entries.slice(0, limit) };
    },
  };
}
