import { existsSync } from "node:fs";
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
  };
}
