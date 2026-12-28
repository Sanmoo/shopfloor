import type { ConfigurationView } from "@factory/administration/api/configuration-view";
import type { InstallationView } from "@factory/administration/api/installation-view";
import type { ProviderUsage } from "@factory/administration/api/provider-usage";
import type { TimeZone } from "@factory/administration/api/time-zone";
import type { Log } from "@factory/shared/log";
import type { Views } from "./api/views.ts";
import { configuration, configurationHistory } from "./configuration.ts";
import { quota } from "./quota.ts";
import { screensOver } from "./screen.ts";
import { status } from "./status.ts";

/** No database, no loop: only the readings of the other parts. */
export function createQueries(deps: {
  readonly log: Log;
  readonly installationView: InstallationView;
  readonly configurationView: ConfigurationView;
  readonly providerUsage: ProviderUsage;
  readonly timeZone: TimeZone;
}): { readonly views: Views } {
  const { configurationView, providerUsage } = deps;
  const screen = screensOver(deps);
  const current = () => configurationView.view();
  const revisions = () => configurationView.revisions();
  return {
    views: {
      status: screen("configuration-view.view", current, status),
      configuration: screen("configuration-view.view", current, configuration),
      configurationHistory: screen("configuration-view.revisions", revisions, configurationHistory),
      quota: screen("provider-usage.view", () => providerUsage.view(), quota),
    },
  };
}
