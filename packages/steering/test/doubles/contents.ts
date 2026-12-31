import { hash } from "node:crypto";
import type { Contents } from "../../src/application/ports.ts";
import { reach, type Writes } from "./writes.ts";

/** `files`: each text by its digest. */
export function contentsInMemory(files: Map<string, string>, writes: Writes): Contents {
  return {
    async add(text) {
      reach(writes);
      const digest = hash("sha256", text);
      files.set(digest, text);
      writes.done += 1;
      return digest;
    },
    async read(digest) {
      reach(writes);
      const text = files.get(digest);
      return text !== undefined && hash("sha256", text) === digest ? text : null;
    },
    async keepOnly(digests) {
      reach(writes);
      for (const digest of files.keys()) if (!digests.has(digest)) files.delete(digest);
      writes.done += 1;
    },
  };
}
