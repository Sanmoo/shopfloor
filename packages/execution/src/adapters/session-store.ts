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
        const { code, message } = error as NodeJS.ErrnoException;
        if (code === "EEXIST") return "file-exists";
        if (code === "ENOENT" || code === "ENOTDIR")
          return existsSync(kept) ? "not-a-folder" : "missing";
        // The disk is of who asked for the copy: thrown, a full one would look like the end of the storage of the Factory. What comes after the comma are the paths.
        return { reason: message.split(", ")[0]! };
      }
    },
  };
}
