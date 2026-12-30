import { randomUUID } from "node:crypto";
import { link, mkdir, open, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Transfers } from "../application/transfers.ts";
import { oneLine } from "./sandbox-replies.ts";
import { tar, type TarEntry } from "./tar.ts";

class NotPacked extends Error {}

async function* entriesOf(folder: string, inside = ""): AsyncGenerator<TarEntry> {
  for (const entry of await readdir(join(folder, inside), { withFileTypes: true })) {
    const path = join(inside, entry.name);
    if (entry.isDirectory()) {
      yield { path, content: null };
      yield* entriesOf(folder, path);
    } else if (entry.isFile()) {
      await using file = await open(join(folder, path));
      const { size: bytes, mode } = await file.stat();
      const isExecutable = (mode & 0o111) !== 0;
      yield { path, content: file.createReadStream(), bytes, isExecutable };
    } else throw new NotPacked(oneLine(`${path} is not a folder nor a file`));
  }
}

async function sync(path: string): Promise<void> {
  await using handle = await open(path);
  await handle.sync();
}

/** The names in `folder` are only made here: nothing that a sandbox says is ever part of a path of this machine. */
export function transfersIn(folder: string): Transfers & {
  /** What a fall left is of no more use. */
  empty(): Promise<void>;
} {
  return {
    async using(work) {
      const path = join(folder, randomUUID());
      await using _left = { [Symbol.asyncDispose]: () => rm(path, { force: true }) };
      return await work(path);
    },
    read: (path) => readFile(path),
    async deliver(path, into) {
      await sync(path);
      // Unlike a rename, it never takes the place of another file.
      await link(path, into);
      await sync(dirname(into));
    },
    async pack(from, path) {
      try {
        await writeFile(path, tar(entriesOf(from)));
        return { kind: "packed" };
      } catch (error) {
        if (error instanceof NotPacked) return { kind: "denied", detail: error.message };
        throw error;
      }
    },
    async empty() {
      await rm(folder, { recursive: true, force: true });
      await mkdir(folder, { mode: 0o700 });
    },
  };
}
