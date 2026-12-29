import { hash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { openContentStore } from "@factory/shared/files";
import type { Contents } from "../application/ports.ts";

export const sha256 = (content: string | Uint8Array): string => hash("sha256", content);

export async function copyTo(
  path: string,
  content: Uint8Array,
  isExecutable: boolean,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, content, { mode: isExecutable ? 0o700 : 0o600 });
}

/** The file is not there, or the disk does not give it back. `add` replaces it without opening it. */
const damages = new Set(["ENOENT", "EACCES", "EIO"]);

export async function openContents(directory: string): Promise<Contents> {
  const store = await openContentStore(directory);
  return {
    add: (content) => store.add(content),
    keepOnly: (digests) => store.keepOnly(digests),
    pathOf: (digest) => store.pathOf(digest),
    copyTo,
    async read(digest) {
      try {
        // Only what was checked goes on, and not another reading of the same file.
        const content = await readFile(store.pathOf(digest));
        return sha256(content) === digest ? content : undefined;
      } catch (error) {
        if (damages.has((error as NodeJS.ErrnoException).code!)) return undefined;
        throw error;
      }
    },
  };
}
