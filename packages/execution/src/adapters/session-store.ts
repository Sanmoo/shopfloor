import { constants, existsSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import { openContentStore } from "@factory/shared/files";
import type { SessionStore } from "../application/ports.ts";

export async function openSessionStore(directory: string): Promise<SessionStore> {
  const store = await openContentStore(directory);
  return {
    ...store,
    async check(digest) {
      if (await store.intact(digest)) return "intact";
      return existsSync(store.pathOf(digest)) ? "altered" : "missing";
    },
    async copy(digest, into) {
      const kept = store.pathOf(digest);
      try {
        // Without space for all of it, Node erases what it wrote.
        await copyFile(kept, into, constants.COPYFILE_EXCL);
        return "copied";
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        if (code === "EEXIST") return "file-exists";
        // The next conversation may have taken its place in the meantime: then, who asks again gets that one.
        if ((code === "ENOENT" || code === "ENOTDIR") && existsSync(kept)) return "not-a-folder";
        throw error;
      }
    },
  };
}
