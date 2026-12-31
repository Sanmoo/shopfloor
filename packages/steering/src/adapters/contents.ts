import { openContentStore } from "@factory/shared/files";
import type { Contents } from "../application/ports.ts";

export async function openContents(directory: string): Promise<Contents> {
  const store = await openContentStore(directory);
  return {
    add: (text) => store.add(new TextEncoder().encode(text)),
    keepOnly: (digests) => store.keepOnly(digests),
  };
}
