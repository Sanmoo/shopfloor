import type { AdministrationFailures } from "@factory/administration/api/administration-failures";
import type { ConfigurationView } from "@factory/administration/api/configuration-view";
import type { InstallationView } from "@factory/administration/api/installation-view";
import type { ProviderUsage } from "@factory/administration/api/provider-usage";
import type { TimeZone } from "@factory/administration/api/time-zone";
import type { DefinitionStatus } from "@factory/definition/api/definition-status";
import type { ExecutionFailures } from "@factory/execution/api/execution-failures";
import type { ImageList } from "@factory/resources/api/image-list";
import type { ResourceAttention } from "@factory/resources/api/resource-attention";
import type { ResourceFailures } from "@factory/resources/api/resource-failures";
import type { SlotOccupation } from "@factory/resources/api/slot-occupation";
import type { Log } from "@factory/shared/log";
import type { SteeringFailures } from "@factory/steering/api/steering-failures";
import type { TicketSituation } from "@factory/steering/api/ticket-situation";
import type { UnitReference } from "./api/unit-reference.ts";
import type { Views } from "./api/views.ts";
import { configuration, configurationHistory } from "./configuration.ts";
import { definition, definitionHistory } from "./definition.ts";
import { images } from "./images.ts";
import { problems } from "./problems.ts";
import { quota } from "./quota.ts";
import { readingWith, screensOver } from "./screen.ts";
import { status } from "./status.ts";
import { ticket, tickets } from "./tickets.ts";
import { unitReferenceOver } from "./unit-reference.ts";

/** No database, no loop: only the readings of the other parts. */
export function createQueries(deps: {
  readonly log: Log;
  readonly installationView: InstallationView;
  readonly administrationFailures: AdministrationFailures;
  readonly configurationView: ConfigurationView;
  readonly definitionStatus: DefinitionStatus;
  readonly providerUsage: ProviderUsage;
  readonly timeZone: TimeZone;
  readonly slotOccupation: SlotOccupation;
  readonly imageList: ImageList;
  readonly resourceAttention: ResourceAttention;
  readonly resourceFailures: ResourceFailures;
  readonly executionFailures: ExecutionFailures;
  readonly steeringFailures: SteeringFailures;
  readonly ticketSituation: TicketSituation;
}): { readonly views: Omit<Views, "works" | "work">; readonly unitReference: UnitReference } {
  const { log, configurationView, definitionStatus, providerUsage, executionFailures } = deps;
  const { administrationFailures, slotOccupation, imageList, resourceAttention, ticketSituation } =
    deps;
  const read = readingWith(log);
  const screen = screensOver({ ...deps, read });
  const configurationNow = () => read("configuration-view.view", () => configurationView.view());
  const revisions = () => read("configuration-view.revisions", () => configurationView.revisions());
  const definitionNow = () => read("definition-status.status", () => definitionStatus.status());
  const slots = () => read("slot-occupation.read", () => slotOccupation.read());
  const kept = () => read("image-list.list", () => imageList.list());
  const ofResources = () => read("resource-failures.list", () => deps.resourceFailures.list());
  const found = () =>
    Promise.all([
      read("resource-attention.list", () => resourceAttention.list()),
      ofResources(),
      read("administration-failures.list", () => administrationFailures.list()),
      read("execution-failures.list", () => executionFailures.list()),
      read("steering-failures.list", () => deps.steeringFailures.list()),
    ]);
  const listed = (source: string | null) =>
    read("ticket-situation.list", () => ticketSituation.list({ source }));
  const known = (written: string) =>
    read("ticket-situation.read", () => ticketSituation.read({ ticket: written }));
  const usage = () => read("provider-usage.view", () => providerUsage.view());
  return {
    views: {
      status: screen(
        () => Promise.all([configurationNow(), definitionNow(), slots(), found(), listed(null)]),
        status,
      ),
      problems: screen(found, problems),
      tickets: ({ source }) =>
        screen(
          () => listed(source),
          (answer, common) => tickets(answer, common, source),
        )(),
      async ticket({ ticket: written }) {
        const answer = await known(written);
        if (answer?.kind === "unknown") {
          const text = `Esta Instalação não conhece o Ticket ${written}.`;
          return { kind: "unknown", text };
        }
        return await screen(
          async () => answer,
          (found, common) => ticket(found, common, written),
        )();
      },
      images: screen(() => Promise.all([kept(), ofResources()]), images),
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
    unitReference: unitReferenceOver(known),
  };
}
