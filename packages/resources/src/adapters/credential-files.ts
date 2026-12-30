import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { readPrivateFile } from "@factory/shared/files";
import type { Log } from "@factory/shared/log";
import type { CredentialFiles } from "../application/credential-files.ts";

export function credentialFilesIn(folder: string, log: Log): CredentialFiles {
  return {
    async key(reference) {
      const file = await readPrivateFile(join(folder, reference));
      if (file.kind === "read") return file.content;
      // The team only hears that it is missing or is not private.
      log({ code: "key-not-read", reference, ...file });
      return null;
    },
    async pathOf(reference) {
      const path = join(folder, reference);
      const refused = { code: "credential-not-granted", reference };
      try {
        // It does not follow a link: a link is neither a file nor a folder.
        const stat = await lstat(path);
        const isPrivate =
          (stat.isFile() || stat.isDirectory()) &&
          stat.uid === process.geteuid?.() &&
          (stat.mode & 0o077) === 0;
        if (isPrivate) return path;
        log({ ...refused, kind: "not-private" });
      } catch (error) {
        log({ ...refused, error });
      }
      return null;
    },
  };
}
