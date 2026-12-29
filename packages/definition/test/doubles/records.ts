import type { DefinitionVersion } from "../../src/api/types.ts";
import type { VersionRepository } from "../../src/application/ports.ts";
import type { KeptVersion } from "../../src/domain/version.ts";
import { reach, type Writes } from "./writes.ts";

/** `kept`: what a small database would have. */
export function versionsInMemory(
  kept: Map<DefinitionVersion, KeptVersion>,
  writes: Writes,
): VersionRepository {
  return {
    find(version) {
      reach(writes);
      return kept.get(version);
    },
    create(version) {
      reach(writes);
      if (kept.has(version.version)) throw new Error(`${version.version} already exists`);
      kept.set(version.version, version);
      writes.done += 1;
    },
    digests() {
      reach(writes);
      return new Set([...kept.values()].flatMap(({ files }) => files.map(({ digest }) => digest)));
    },
  };
}
