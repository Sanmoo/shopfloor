import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { mkdir, open, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

async function syncFolder(folder: string): Promise<void> {
  await using handle = await open(folder);
  await handle.sync();
}

/** `target` answers the final path, from the path of the copy that is already on disk. */
async function place(
  folder: string,
  content: string | Uint8Array | AsyncIterable<Uint8Array>,
  target: (copy: string) => string | Promise<string>,
): Promise<string> {
  const copy = join(folder, `.${randomUUID()}.tmp`);
  try {
    {
      await using file = await open(copy, "wx", 0o600);
      await file.writeFile(content);
      await file.sync();
    }
    const path = await target(copy);
    await rename(copy, path);
    await syncFolder(folder);
    return path;
  } catch (error) {
    // What matters is the first failure. A copy that stays behind is never read.
    await rm(copy, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** Temporary name in the same folder, sync, rename, sync the folder. */
export async function writeDurably(path: string, content: string | Uint8Array): Promise<void> {
  await place(dirname(path), content, () => path);
}

export type ContentStore = {
  /** The SHA-256 of the copy, not of the source. Answers only when the file is on disk. */
  add(source: Uint8Array | { path: string }): Promise<string>;
  pathOf(digest: string): string;
  intact(digest: string): Promise<boolean>;
  remove(digest: string): Promise<void>;
  /** Removes what the database does not mention. Only while recovering, at the start. */
  keepOnly(digests: ReadonlySet<string>): Promise<void>;
};

// It opens the file only when someone reads: a stream that nobody reads yet would throw outside any `catch`.
async function* read(path: string): AsyncGenerator<Uint8Array> {
  yield* createReadStream(path);
}

async function digestOf(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of read(path)) hash.update(chunk);
  return hash.digest("hex");
}

export async function openContentStore(directory: string): Promise<ContentStore> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await syncFolder(dirname(directory));
  const pathOf = (digest: string) => join(directory, digest);

  return {
    async add(source) {
      const content = source instanceof Uint8Array ? source : read(source.path);
      return basename(
        await place(directory, content, async (copy) => pathOf(await digestOf(copy))),
      );
    },
    pathOf,
    async intact(digest) {
      try {
        return (await digestOf(pathOf(digest))) === digest;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw error;
      }
    },
    remove: (digest) => rm(pathOf(digest), { force: true }),
    async keepOnly(digests) {
      for (const name of await readdir(directory)) {
        if (!digests.has(name)) await rm(join(directory, name), { force: true });
      }
    },
  };
}

export type PrivateFile =
  | { kind: "read"; content: string }
  | { kind: "missing" }
  | { kind: "not-private" }
  | { kind: "unreadable"; reason: string };

/** The only way to read a credential file: a regular file, of the user that runs the Factory, closed to everyone else, not a link. */
export async function readPrivateFile(path: string): Promise<PrivateFile> {
  try {
    // O_NONBLOCK: to open a named pipe would wait for someone to write in it.
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
    await using file = await open(path, flags);
    const stat = await file.stat();
    const isPrivate =
      stat.isFile() && stat.uid === process.geteuid?.() && (stat.mode & 0o077) === 0;
    if (!isPrivate) return { kind: "not-private" };
    return { kind: "read", content: await file.readFile("utf8") };
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === "ENOENT") return { kind: "missing" };
    // What O_NOFOLLOW answers for a link.
    if (code === "ELOOP") return { kind: "not-private" };
    return { kind: "unreadable", reason: message };
  }
}
