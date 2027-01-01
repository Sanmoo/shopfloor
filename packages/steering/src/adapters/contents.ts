import { hash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { openContentStore } from "@factory/shared/files";
import type { Log } from "@factory/shared/log";
import type { Contents } from "../application/ports.ts";

export const sha256 = (text: string): string => hash("sha256", text);

export async function openContents(directory: string, log: Log): Promise<Contents> {
  const store = await openContentStore(directory);
  return {
    add: (text) => store.add(new TextEncoder().encode(text)),
    async read(digest) {
      try {
        // Only what was checked goes on, and not another reading of the same file.
        const content = await readFile(store.pathOf(digest));
        if (hash("sha256", content) === digest) return content.toString("utf8");
        log({ code: "content-altered", digest });
      } catch (error) {
        log({ code: "content-not-read", digest, error });
      }
      return null;
    },
    keepOnly: (digests) => store.keepOnly(digests),
  };
}
