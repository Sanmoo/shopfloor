import type { ConfigurationView } from "@factory/administration/api/configuration-view";
import type { InstallationView } from "@factory/administration/api/installation-view";
import type { ProviderUsage } from "@factory/administration/api/provider-usage";
import type { TimeZone } from "@factory/administration/api/time-zone";
import type { DefinitionStatus } from "@factory/definition/api/definition-status";
import type { Log } from "@factory/shared/log";
import type { Views } from "./api/views.ts";
import { configuration, configurationHistory } from "./configuration.ts";
import { definition, definitionHistory } from "./definition.ts";
import { quota } from "./quota.ts";
import { readingWith, screensOver } from "./screen.ts";
import { status } from "./status.ts";

/** No database, no loop: only the readings of the other parts. */
export function createQueries(deps: {
  readonly log: Log;
  readonly installationView: InstallationView;
  readonly configurationView: ConfigurationView;
  readonly definitionStatus: DefinitionStatus;
  readonly providerUsage: ProviderUsage;
  readonly timeZone: TimeZone;
}): { readonly views: Views } {
  const { log, configurationView, definitionStatus, providerUsage } = deps;
  const read = readingWith(log);
  const screen = screensOver({ ...deps, read });
  const configurationNow = () => read("configuration-view.view", () => configurationView.view());
  const revisions = () => read("configuration-view.revisions", () => configurationView.revisions());
  const definitionNow = () => read("definition-status.status", () => definitionStatus.status());
  const usage = () => read("provider-usage.view", () => providerUsage.view());
  return {
    views: {
      status: screen(() => Promise.all([configurationNow(), definitionNow()]), status),
      definition: screen(definitionNow, definition),
      definitionHistory({ limit }) {
        const applications = () =>
          read("definition-status.history", () => definitionStatus.history({ limit: limit + 1 }));
        return screen(applications, (answer, common) => definitionHistory(answer, common, limit))();
      },
      configuration: screen(configurationNow, configuration),
      configurationHistory: screen(revisions, configurationHistory),
      quota: screen(usage, quota),
    },
  };
}
