import { referencesOf, settingsOf, type Settings } from "../domain/configuration.ts";
import type { Configurations } from "./ports.ts";

/** What the other modules read of the Configuration in force. Nothing is kept: a new revision holds in the next call. */
export function createConfigurationReads(deps: {
  readonly configurations: Configurations;
  /** The folder of the credentials. */
  readonly credentials: string;
}) {
  const { configurations, credentials } = deps;

  const reading = <Values extends object>(
    valuesOf: (settings: Settings, revision: number) => Values,
  ) => ({
    async current() {
      const revision = configurations.find();
      if (revision === undefined) return { kind: "not-configured" } as const;
      const values = valuesOf(settingsOf(revision.document), revision.number);
      return { kind: "configured", ...values } as const;
    },
  });

  return {
    trustSource: reading(({ definition: { repository: source, branch, apply } }, revision) => ({
      revision,
      source,
      branch,
      apply,
    })),
    reservedReferences: reading((settings) => ({ references: referencesOf(settings) })),
    sandboxProviders: reading(({ sandboxProviders: providers }) => ({ providers })),
    harnessSettings: reading(({ piRetries, simultaneousDelegations }) => ({
      piRetries,
      simultaneousDelegations,
    })),
    pollingCadence: reading(({ pollingSeconds: seconds }) => ({ seconds })),
    timeZone: reading(({ timeZone }) => ({ timeZone })),
    async account() {
      const revision = configurations.find();
      if (revision === undefined) {
        const detail = "A Instalação não tem Configuração vigente. Aplique o `config.yaml`.";
        return { kind: "no-account", detail } as const;
      }
      const { id: appId, privateKey } = settingsOf(revision.document).githubApp;
      return { kind: "known", appId, privateKeyPath: `${credentials}/${privateKey}` } as const;
    },
  };
}
