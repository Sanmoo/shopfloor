import { copyTo, sha256 } from "../../src/adapters/contents.ts";
import type { Contents } from "../../src/application/ports.ts";
import { reach, type Writes } from "./writes.ts";

/** `bytes`: by the SHA-256. A test damages a file by changing or removing its bytes there. */
export function contentsInMemory(bytes: Map<string, Uint8Array>, writes: Writes): Contents {
  return {
    async read(digest) {
      reach(writes);
      const content = bytes.get(digest);
      return content && sha256(content) === digest ? content : undefined;
    },
    async add(content) {
      reach(writes);
      bytes.set(sha256(content), content);
      writes.done += 1;
    },
    async keepOnly(digests) {
      reach(writes);
      for (const digest of bytes.keys()) if (!digests.has(digest)) bytes.delete(digest);
      writes.done += 1;
    },
    pathOf: (digest) => `contents/${digest}`,
    copyTo,
  };
}
