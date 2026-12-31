import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ChangeExport, ExportedReference } from "../src/api/change-export.ts";

type Exported = Omit<
  Extract<Awaited<ReturnType<ChangeExport["exportCommits"]>>, { kind: "exported" }>,
  "kind" | "file"
>;

/** An agent of `unit` works in a sandbox, and nothing is kept yet. */
export type ChangeExportSetup = {
  /** Again over the same records, as after a fall, and nothing else starts. */
  open: () => Promise<ChangeExport>;
  unit: string;
  /** The absolute path of a folder that exists, with nothing in it. */
  folder: string;
  /** Saves one commit. */
  save: () => Promise<void>;
  /** One activity leaves a version, and the next one saves two commits: one in its branch, and one out of it. */
  work: () => Promise<{
    readonly version: string;
    readonly progress: string;
    readonly loose: string;
  }>;
  /** Saves the files that the agent did not commit, and a commit whose history does not begin where the unit does. */
  interrupt: () => Promise<{ readonly emergency: string; readonly refused: string }>;
  /** The local copy of the repository is deleted and, if `isBack`, comes again from GitHub. The records stay. */
  lose: (isBack: boolean) => Promise<void>;
  /** After `work`: a part of the disk is damaged, and of the three only the version is still whole. */
  loseAfterVersion: () => Promise<void>;
  /** The record of the unit cannot be read any more. */
  damage: () => Promise<void>;
  /** The Work is over. */
  end: () => Promise<void>;
  /** The names in the file, with their commits, for a repository that only has `dependsOn`. */
  openFile: (file: string, dependsOn: string) => Promise<Readonly<Record<string, string>>>;
  /** What is in that path. undefined: nothing. */
  read: (path: string) => Promise<string | undefined>;
  write: (path: string, content: string) => Promise<void>;
  /** The names in `folder`. */
  list: () => Promise<readonly string[]>;
  /** From now on, nobody may write in `folder`. */
  forbid: () => Promise<void>;
};

async function exported(setup: ChangeExportSetup) {
  const { unit, folder: into } = setup;
  const answer = await (await setup.open()).exportCommits({ unit, into });
  assert(answer.kind === "exported", answer.kind);
  assert.equal(answer.file, `${into}/${unit}.bundle`);
  assert.deepEqual(await setup.list(), [`${unit}.bundle`]);
  assert.deepEqual(
    await setup.openFile(answer.file, answer.dependsOn),
    Object.fromEntries(answer.references.map(({ name, commit }) => [name, commit])),
  );
  return answer;
}

const told = ({ references }: Exported) =>
  references.map(({ commit, role, incomplete }) => ({ commit, role, incomplete }));

export const changeExportContractTests = contractTests<ChangeExport, ChangeExportSetup>(
  "change-export",
  "provided",
  {
    exportCommits: {
      exported: {
        "the version, the progress and what stayed aside, also after the end of the Work": async (
          setup,
        ) => {
          const { version, progress, loose } = await setup.work();
          await setup.end();
          const answer = await exported(setup);
          assert.deepEqual(told(answer), [
            { commit: version, role: "version", incomplete: false },
            { commit: progress, role: "progress", incomplete: false },
            { commit: loose, role: "loose", incomplete: true },
          ]);
          assert.isEmpty(answer.missing);
          return answer;
        },
        "what the Factory committed is incomplete, and what it refused is loose": async (setup) => {
          const { emergency, refused } = await setup.interrupt();
          const answer = await exported(setup);
          assert.deepEqual(told(answer), [
            { commit: emergency, role: "progress", incomplete: true },
            { commit: refused, role: "loose", incomplete: true },
          ]);
          return answer;
        },
        "what is still whole, and it says what is not": async (setup) => {
          const { version, progress, loose } = await setup.work();
          await setup.loseAfterVersion();
          const answer = await exported(setup);
          assert.deepEqual(told(answer), [{ commit: version, role: "version", incomplete: false }]);
          assert.sameMembers([...answer.missing], [progress, loose]);
          return answer;
        },
      },
      "not-a-folder": {
        "it does not exist, or it is a file, whatever the unit": async (setup) => {
          const { folder } = setup;
          await setup.write(`${folder}/file`, "of somebody else");
          const changeExport = await setup.open();
          const unit = "another-unit";
          const missing = await changeExport.exportCommits({ unit, into: `${folder}/none` });
          assert.equal(missing.kind, "not-a-folder");
          const inside = await changeExport.exportCommits({ unit, into: `${folder}/file/none` });
          assert.equal(inside.kind, "not-a-folder");
          return await changeExport.exportCommits({ unit, into: `${folder}/file` });
        },
      },
      "unknown-unit": {
        "nobody registered it": async (setup) => {
          const changeExport = await setup.open();
          return await changeExport.exportCommits({ unit: "another-unit", into: setup.folder });
        },
      },
      unreadable: {
        "its record is damaged, and nothing is written": async (setup) => {
          const { unit, folder: into } = setup;
          await setup.save();
          await setup.damage();
          const answer = await (await setup.open()).exportCommits({ unit, into });
          assert.deepEqual(await setup.list(), []);
          return answer;
        },
      },
      "nothing-kept": {
        "nothing is written, also over a file": async (setup) => {
          const { unit, folder: into } = setup;
          const changeExport = await setup.open();
          assert.equal((await changeExport.exportCommits({ unit, into })).kind, "nothing-kept");
          assert.deepEqual(await setup.list(), []);
          await setup.write(`${into}/${unit}.bundle`, "of somebody else");
          return await changeExport.exportCommits({ unit, into });
        },
      },
      "commits-missing": {
        "the copy of the repository was deleted, also when it came back without them": async (
          setup,
        ) => {
          const { unit, folder: into } = setup;
          await setup.save();
          await setup.write(`${into}/${unit}.bundle`, "of somebody else");
          await setup.lose(false);
          const deleted = await (await setup.open()).exportCommits({ unit, into });
          assert.equal(deleted.kind, "commits-missing");
          await setup.lose(true);
          const answer = await (await setup.open()).exportCommits({ unit, into });
          assert.lengthOf(await setup.list(), 1);
          return answer;
        },
      },
      "file-exists": {
        "what was there stays as it was, also where nobody may write": async (setup) => {
          const { unit, folder: into } = setup;
          const path = `${into}/${unit}.bundle`;
          await setup.save();
          await setup.write(path, "of somebody else");
          const changeExport = await setup.open();
          assert.equal((await changeExport.exportCommits({ unit, into })).kind, "file-exists");
          await setup.forbid();
          const answer = await changeExport.exportCommits({ unit, into });
          assert.equal(await setup.read(path), "of somebody else");
          assert.lengthOf(await setup.list(), 1);
          return answer;
        },
      },
      "not-written": {
        "the folder does not let anyone write": async (setup) => {
          const { unit, folder: into } = setup;
          await setup.save();
          await setup.forbid();
          const answer = await (await setup.open()).exportCommits({ unit, into });
          assert.deepEqual(answer, { kind: "not-written", reason: "EACCES: permission denied" });
          assert.deepEqual(await setup.list(), []);
          return answer;
        },
      },
    },
  },
);

export const sampleReference = (
  unit: string,
  other: Partial<ExportedReference> = {},
): ExportedReference => {
  const commit = other.commit ?? "c3d4e5f".padEnd(40, "0");
  const name = `refs/units/${unit}/${commit}`;
  return { name, commit, role: "version", incomplete: false, ...other };
};

/** `kept`: what each unit has. `files`: what is in each path. `folders`: the ones that exist. `closed`: of these, the ones where nobody may write. */
export function changeExportStandIn(): ChangeExport & {
  readonly kept: Map<string, Exported | "unreadable">;
  readonly files: Map<string, string>;
  readonly folders: Set<string>;
  readonly closed: Set<string>;
} {
  const kept = new Map<string, Exported | "unreadable">();
  const files = new Map<string, string>();
  const folders = new Set<string>();
  const closed = new Set<string>();
  return {
    kept,
    files,
    folders,
    closed,
    async exportCommits({ unit, into }) {
      if (!folders.has(into)) return { kind: "not-a-folder" };
      const found = kept.get(unit);
      if (found === undefined) return { kind: "unknown-unit" };
      if (found === "unreadable") return { kind: found };
      if (found.references.length === 0)
        return { kind: found.missing.length > 0 ? "commits-missing" : "nothing-kept" };
      const file = `${into}/${unit}.bundle`;
      if (files.has(file)) return { kind: "file-exists" };
      if (closed.has(into)) return { kind: "not-written", reason: "EACCES: permission denied" };
      files.set(file, JSON.stringify(found));
      return { kind: "exported", file, ...found };
    },
  };
}
