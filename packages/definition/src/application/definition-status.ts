import type { DefinitionStatus } from "../api/definition-status.ts";
import type { KeptVersions } from "./kept-versions.ts";
import type { InstallationRepository } from "./ports.ts";

export function createDefinitionStatus({
  installation,
  reload,
}: {
  readonly installation: InstallationRepository;
  readonly reload: KeptVersions["reload"];
}): DefinitionStatus {
  return {
    async status() {
      const { applied, source } = installation.find();
      if (applied === null) return { kind: "read", applied, source };
      // Whoever became the applied one has the last line.
      const { at: appliedAt, author } = installation.history(1)[0]!;
      const intact = (await reload(applied.version)) !== undefined;
      return { kind: "read", applied: { ...applied, appliedAt, author, intact }, source };
    },
    async history({ limit }) {
      const entries = installation
        .history(limit)
        .map(({ at: recordedAt, ...application }) => ({ ...application, recordedAt }));
      return { kind: "read", entries };
    },
  };
}
