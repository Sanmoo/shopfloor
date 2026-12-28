import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ConfigurationApplication } from "../src/api/configuration-application.ts";
import type { Command } from "../src/api/types.ts";

type Checked = Awaited<ReturnType<ConfigurationApplication["check"]>>;
type Applied = Awaited<ReturnType<ConfigurationApplication["apply"]>>;

export type ConfigurationApplicationSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<ConfigurationApplication>;
  /** Changes `config.yaml`, and answers what `check` has to say of it.
   *  `new`: serves, and is never what it was. `wrong`: two problems of its own. `refused`: each of two modules has a problem with it.
   *  `inconclusive`: a module could not tell. */
  write: (
    file: "new" | "comment" | "wrong" | "refused" | "inconclusive" | "missing" | "link" | "large",
  ) => Promise<Checked>;
  /** How many times the other modules were asked. */
  validations: () => number;
  /** The number of the revision in force, by a read, or 0. */
  revision: () => Promise<number>;
  /** Uses the identity in another act. */
  useElsewhere: (command: Command) => Promise<void>;
};

const command = { id: "1-6a3f0c52-0d3b-4d0e-9f57-3c1f2f0a7b11", author: "ops" };
const another = { id: "1-b1c7de90-58a4-4c39-8a55-91d0c7c5e222", author: "ana" };
const old = { id: "0-c92e4f1a-7b06-4a7e-b8a3-20d6e1f4a333", author: "ops" };

/** `check` says of the file what it has to say. */
async function checked(
  { open, write }: ConfigurationApplicationSetup,
  file: Parameters<ConfigurationApplicationSetup["write"]>[0],
): Promise<Checked> {
  const expected = await write(file);
  const answer = await (await open()).check();
  assert.deepEqual(answer, expected);
  return answer;
}

/** `apply` refuses with what `check` says, and nothing changes. */
async function refused(
  setup: ConfigurationApplicationSetup,
  file: Parameters<ConfigurationApplicationSetup["write"]>[0],
): Promise<Applied> {
  const expected = await setup.write(file);
  const answer = await (await setup.open()).apply({ command });
  assert.deepEqual<unknown>(answer, expected);
  assert.equal(await setup.revision(), 0);
  return answer;
}

async function notKept(
  setup: ConfigurationApplicationSetup,
  file: "missing" | "large",
): Promise<Applied> {
  const answer = await refused(setup, file);
  await setup.write("new");
  assert.equal((await (await setup.open()).apply({ command })).kind, "applied");
  return answer;
}

export const configurationApplicationContractTests = contractTests<
  ConfigurationApplication,
  ConfigurationApplicationSetup
>("configuration-application", "provided", {
  check: {
    acceptable: {
      "with what changes, and records nothing": async (setup) => {
        const answer = await checked(setup, "new");
        assert.equal(await setup.revision(), 0);
        return answer;
      },
    },
    "nothing-to-apply": {
      "only a comment changed": async (setup) => {
        await setup.write("new");
        await (await setup.open()).apply({ command });
        return await checked(setup, "comment");
      },
    },
    refused: {
      "every problem at once": async (setup) => {
        const answer = await checked(setup, "wrong");
        assert(answer.kind === "refused");
        assert.lengthOf(answer.problems, 2);
        return answer;
      },
    },
    missing: {
      "nobody created it": (setup) => checked(setup, "missing"),
    },
    unreadable: {
      "it is a link": (setup) => checked(setup, "link"),
      "it has more than 64 KiB": (setup) => checked(setup, "large"),
    },
  },
  apply: {
    applied: {
      "the first revision": async ({ open, write, revision }) => {
        const expected = await write("new");
        assert(expected.kind === "acceptable");
        const answer = await (await open()).apply({ command });
        assert.deepEqual(answer, { ...expected, kind: "applied", revision: 1 });
        assert(expected.changes.every(({ before }) => before === null));
        assert.equal(await revision(), 1);
        return answer;
      },
      "another revision, with what changed": async ({ open, write, revision }) => {
        const application = await open();
        await write("new");
        await application.apply({ command });
        const expected = await write("new");
        const answer = await application.apply({ command: another });
        assert.deepEqual<unknown>(answer, { ...expected, kind: "applied", revision: 2 });
        assert.equal(await revision(), 2);
        return answer;
      },
      "the same identity, after a restart, whatever the file says now": async (setup) => {
        const { open, write, validations, revision } = setup;
        await write("new");
        const answer = await (await open()).apply({ command });
        const asked = validations();
        for (const file of ["new", "missing"] as const) {
          await write(file);
          assert.deepEqual(await (await open()).apply({ command }), answer);
        }
        assert.equal(validations(), asked);
        assert.equal(await revision(), 1);
        return answer;
      },
      "the same identity, twice at the same time": async ({ open, write, revision }) => {
        const application = await open();
        await write("new");
        const [answer, repeated] = await Promise.all([
          application.apply({ command }),
          application.apply({ command }),
        ]);
        assert.deepEqual(repeated, answer);
        assert.equal(await revision(), 1);
        return answer;
      },
    },
    "nothing-to-apply": {
      "the same file, also when it is repeated after a change": async (setup) => {
        const application = await setup.open();
        await setup.write("new");
        await application.apply({ command });
        const answer = await application.apply({ command: another });
        await setup.write("new");
        assert.deepEqual(await application.apply({ command: another }), answer);
        assert.equal(await setup.revision(), 1);
        return answer;
      },
    },
    refused: {
      "a problem of its own, without asking the other modules": async (setup) => {
        const answer = await refused(setup, "wrong");
        assert.equal(setup.validations(), 0);
        return answer;
      },
      "every module is asked, and their problems come together": (setup) =>
        refused(setup, "refused"),
      "a module could not tell": (setup) => refused(setup, "inconclusive"),
    },
    missing: {
      "it is not kept: the same identity tries again": (setup) => notKept(setup, "missing"),
    },
    unreadable: {
      "it is not kept: the same identity tries again": (setup) => notKept(setup, "large"),
    },
    conflict: {
      "the identity was used by another act": async ({ open, write, revision, useElsewhere }) => {
        await write("new");
        await useElsewhere(command);
        const answer = await (await open()).apply({ command });
        assert.equal(await revision(), 0);
        return answer;
      },
    },
    "stale-epoch": {
      "an identity of the Epoch 0, also when it is repeated": async (setup) => {
        const application = await setup.open();
        await setup.write("new");
        const answer = await application.apply({ command: old });
        assert.deepEqual(await application.apply({ command: old }), answer);
        assert.equal(await setup.revision(), 0);
        return answer;
      },
    },
  },
});

/** `file`: what `check` answers now. `elsewhere`: the identities that another act used. `revision`: the number of the last one. */
export function configurationApplicationStandIn(): ConfigurationApplication & {
  file: Checked;
  revision: number;
  readonly elsewhere: Set<string>;
} {
  const kept = new Map<string, Applied>();
  return {
    file: { kind: "nothing-to-apply" },
    revision: 0,
    elsewhere: new Set(),
    async check() {
      return this.file;
    },
    async apply({ command: { id } }) {
      const known = kept.get(id);
      if (known) return known;
      if (this.elsewhere.has(id)) return { kind: "conflict" };
      if (id.startsWith("0-")) return { kind: "stale-epoch" };
      const { file } = this;
      if (file.kind === "missing" || file.kind === "unreadable") return file;
      if (file.kind !== "acceptable") {
        kept.set(id, file);
        return file;
      }
      this.revision += 1;
      this.file = { kind: "nothing-to-apply" };
      const answer: Applied = { ...file, kind: "applied", revision: this.revision };
      kept.set(id, answer);
      return answer;
    },
  };
}
