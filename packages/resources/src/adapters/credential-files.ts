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
  };
}
