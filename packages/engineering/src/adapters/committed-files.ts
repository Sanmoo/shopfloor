import { mkdir, symlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { runGit } from "@factory/shared/command";
import type { Log } from "@factory/shared/log";
import type { DeclarationFile } from "@factory/resources/api/types";
import type { CommittedFiles } from "../application/ports.ts";
import { createGit } from "./git.ts";
import { folderIn } from "./repositories.ts";

/** `path`: a character for each byte, because a name in Git may not be UTF-8. `size`: in bytes. */
type Entry = {
  readonly path: string;
  readonly kind: "file" | "executable" | "link" | "submodule";
  readonly object: string;
  readonly size: number;
};
type NotListed = { readonly kind: "damaged" | "too-large" | "failed" };

const mebibyte = 1024 * 1024;
/** A list of files grows with the repository: a million of them take some 100 MiB. */
const largestList = 256 * mebibyte;
/** Of the contents in memory at once, unless a file alone has more. */
const largestRead = 32 * mebibyte;
/** `<object> blob <size>`, with room for both. */
const headerBytes = 128;

/** `git` shows every other file as `100644`, also one of an old commit. */
const kinds: Readonly<Record<string, Entry["kind"]>> = {
  "100755": "executable",
  "120000": "link",
  "160000": "submodule",
};
const isRegular = ({ kind }: Entry) => kind === "file" || kind === "executable";

/** What `ls-tree -z --long` writes for a file: `100644 blob <object>      12<tab>docs/rules.md`. Without `--long`, there is no size. */
function entryIn(record: string): Entry {
  const tab = record.indexOf("\t");
  const [mode, , object, size = "-"] = record.slice(0, tab).split(/ +/) as [
    string,
    string,
    string,
    string?,
  ];
  // `git` writes `-` for a submodule, and `BAD` for an object that is missing. The reading finds that one.
  return {
    path: record.slice(tab + 1),
    kind: kinds[mode] ?? "file",
    object,
    size: Number(size) || 0,
  };
}

/** What `cat-file --batch` writes for each object: the header, a line break, the bytes and another line break. undefined: one is missing. */
function contentsIn(output: Buffer, entries: readonly Entry[]): Buffer[] | undefined {
  let end = 0;
  const contents: Buffer[] = [];
  for (const { object, size } of entries) {
    const header = `${object} blob ${size}\n`;
    const start = end + header.length;
    // An object that is missing does not make the command fail.
    if (output.toString("latin1", end, start) !== header) return undefined;
    end = start + size + 1;
    contents.push(output.subarray(start, start + size));
  }
  return contents;
}

/** `contents`: of the regular ones, in the same order. */
function filesIn(
  folder: string,
  entries: readonly Entry[],
  contents: readonly Uint8Array[],
): DeclarationFile[] {
  const rest = contents.values();
  return entries.map((entry) => {
    // The folder itself may be a link, a submodule or a file.
    const path = Buffer.from(entry.path, "latin1").toString().replace(`${folder}/`, "");
    const content = isRegular(entry) ? rest.next().value! : null;
    return { path, content, executable: entry.kind === "executable" };
  });
}

/** As many as fit in the memory each time. */
function* groupsOf(entries: readonly Entry[]): Generator<readonly Entry[]> {
  let group: Entry[] = [];
  let bytes = 0;
  for (const entry of entries) {
    const more = entry.size + headerBytes;
    if (group.length > 0 && bytes + more > largestRead) {
      yield group;
      group = [];
      bytes = 0;
    }
    group.push(entry);
    bytes += more;
  }
  yield group;
}

/** Git keeps these in a commit made by hand, and they lead out of the folder, or make it a repository. */
const isUnsafe = (path: string) => path.split("/").some((name) => /^(|\.|\.\.|\.git)$/i.test(name));

/**
 * `directory`: of the module. No command here writes a file, and so `git` applies no attribute, filter or conversion: a `.gitattributes`
 * of the target could name a program.
 */
export function createCommittedFiles(deps: {
  directory: string;
  log: Log;
  runGit: typeof runGit;
  /** Of the module. */
  stopping: AbortSignal;
}): CommittedFiles & {
  /** Needs no content in the repository. Every regular file comes empty. `objects`: the contents that `readFolder` needs there. */
  listFolder(from: Parameters<CommittedFiles["readFolder"]>[0]): Promise<
    | {
        readonly kind: "listed";
        readonly files: readonly DeclarationFile[];
        readonly objects: readonly string[];
      }
    | NotListed
  >;
} {
  const { directory, stopping: signal } = deps;
  const run = createGit(deps);

  async function list(
    cwd: string,
    maxOutputBytes: number,
    args: readonly string[],
  ): Promise<{ readonly kind: "listed"; readonly entries: readonly Entry[] } | NotListed> {
    const command = { signal, maxOutputBytes };
    const listed = await run(cwd, ["ls-tree", "-r", "-z", ...args], command);
    if (listed.kind !== "done")
      return { kind: listed.kind === "refused" ? "damaged" : listed.kind };
    const records = listed.output.toString("latin1").split("\0").slice(0, -1);
    return { kind: "listed", entries: records.map(entryIn) };
  }

  async function read(cwd: string, entries: readonly Entry[]) {
    const bytes = entries.reduce((sum, { size }) => sum + size + headerBytes, 0);
    const input = entries.map(({ object }) => `${object}\n`).join("");
    const command = { signal, input, maxOutputBytes: bytes + mebibyte };
    const ran = await run(cwd, ["cat-file", "--batch"], command);
    if (ran.kind !== "done")
      return { kind: ran.kind === "refused" ? "damaged" : "failed" } as const;
    const contents = contentsIn(ran.output, entries);
    return contents ? ({ kind: "read", contents } as const) : ({ kind: "damaged" } as const);
  }

  return {
    async listFolder({ number, commit, folder }) {
      const cwd = folderIn(directory, number);
      const listed = await list(cwd, mebibyte, [commit, "--", folder]);
      if (listed.kind !== "listed") return listed;
      const { entries } = listed;
      const files = filesIn(
        folder,
        entries,
        entries.filter(isRegular).map(() => new Uint8Array()),
      );
      // Also of a link: `--long` asks for its size.
      const blobs = entries.filter(({ kind }) => kind !== "submodule");
      return { kind: "listed", files, objects: blobs.map(({ object }) => object) };
    },

    async readFolder({ number, commit, folder }) {
      const cwd = folderIn(directory, number);
      const listed = await list(cwd, mebibyte, ["--long", commit, "--", folder]);
      if (listed.kind !== "listed") return listed;
      const { entries } = listed;
      if (entries.length === 0) return { kind: "missing" };

      const regular = entries.filter(isRegular);
      let left = mebibyte + 1;
      const isTooLarge = regular.reduce((sum, { size }) => sum + size, 0) >= left;
      // Who checks refuses much less than this, by the length alone: nobody has to read it.
      const placeOf = ({ size }: Entry) => {
        const length = Math.min(size, left);
        left -= length;
        return new Uint8Array(length);
      };
      const found = isTooLarge
        ? ({ kind: "read", contents: regular.map(placeOf) } as const)
        : await read(cwd, regular);
      if (found.kind !== "read") return found;
      return { kind: "read", files: filesIn(folder, entries, found.contents) };
    },

    async writeAll({ number, commit, into }) {
      const cwd = folderIn(directory, number);
      const listed = await list(cwd, largestList, ["--long", commit]);
      if (listed.kind === "too-large") throw new Error(`the commit ${commit} has too many files`);
      if (listed.kind !== "listed") return { kind: listed.kind };
      const { entries } = listed;
      const unsafe = entries.find(({ path }) => isUnsafe(path));
      if (unsafe)
        throw new Error(`the commit ${commit} has the path ${JSON.stringify(unsafe.path)}`);

      const placeOf = (path: string) =>
        Buffer.from(`${Buffer.from(into).toString("latin1")}/${path}`, "latin1");
      const folders = entries.map(({ path, kind }) =>
        kind === "submodule" ? path : dirname(path),
      );
      // Every one is there before the first link: no link takes its place, and leads a file out.
      for (const folder of new Set(folders)) await mkdir(placeOf(folder), { recursive: true });
      for (const group of groupsOf(entries.filter(({ kind }) => kind !== "submodule"))) {
        const found = await read(cwd, group);
        if (found.kind !== "read") return found;
        for (const [index, { path, kind }] of group.entries()) {
          const content = found.contents[index]!;
          const mode = kind === "executable" ? 0o755 : 0o644;
          // It never writes over another one: a commit made by hand may have the same path twice.
          if (kind === "link") await symlink(content, placeOf(path));
          else await writeFile(placeOf(path), content, { mode, flag: "wx" });
        }
      }
      return { kind: "written" };
    },
  };
}
