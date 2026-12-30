import type { DefinitionVersion } from "../../src/api/types.ts";
import type { InstallationRepository, VersionRepository } from "../../src/application/ports.ts";
import type { Application, SourceReading } from "../../src/domain/installation.ts";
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

/** `applications`: the history, from the oldest. */
export type KeptInstallation = {
  applications: readonly Application[];
  source: SourceReading | null;
};

export function installationInMemory(
  state: KeptInstallation,
  writes: Writes,
): InstallationRepository {
  const current = () => {
    const version = state.applications.at(-1)?.version;
    return {
      applied: version ? { version, commit: version.slice(-40) } : null,
      applications: state.applications.length,
      source: state.source,
    };
  };
  return {
    find() {
      reach(writes);
      return current();
    },
    update(decide) {
      reach(writes);
      state.applications = [...state.applications, decide(current())];
      writes.done += 1;
    },
    observe(decide) {
      reach(writes);
      state.source = decide(current());
      writes.done += 1;
    },
  };
}
