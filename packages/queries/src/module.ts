import type { AdministrationFailures } from "@factory/administration/api/administration-failures";
import type { ConfigurationView } from "@factory/administration/api/configuration-view";
import type { InstallationView } from "@factory/administration/api/installation-view";
import type { ProviderUsage } from "@factory/administration/api/provider-usage";
import type { TimeZone } from "@factory/administration/api/time-zone";
import type { DefinitionStatus } from "@factory/definition/api/definition-status";
import type { ChangeSituation } from "@factory/engineering/api/change-situation";
import type { EngineeringFailures } from "@factory/engineering/api/engineering-failures";
import type { ReadinessSituation } from "@factory/engineering/api/readiness-situation";
import type { ExecutionFailures } from "@factory/execution/api/execution-failures";
import type { RunHistory } from "@factory/execution/api/run-history";
import type { RunSituation } from "@factory/execution/api/run-situation";
import type { ImageList } from "@factory/resources/api/image-list";
import type { OwnerResources } from "@factory/resources/api/owner-resources";
import type { ResourceAttention } from "@factory/resources/api/resource-attention";
import type { ResourceFailures } from "@factory/resources/api/resource-failures";
import type { SlotOccupation } from "@factory/resources/api/slot-occupation";
import type { Log } from "@factory/shared/log";
import type { SteeringFailures } from "@factory/steering/api/steering-failures";
import type { TicketSituation } from "@factory/steering/api/ticket-situation";
import type { WorkSituation } from "@factory/steering/api/work-situation";
import type { UnitReference } from "./api/unit-reference.ts";
import type { Views } from "./api/views.ts";
import { configuration, configurationHistory } from "./configuration.ts";
import { definition, definitionHistory } from "./definition.ts";
import { images } from "./images.ts";
import { problems, unitsIn } from "./problems.ts";
import { quota } from "./quota.ts";
import { readingWith, screensOver } from "./screen.ts";
import { status } from "./status.ts";
import { ticket, tickets } from "./tickets.ts";
import { unitReferenceOver } from "./unit-reference.ts";
import { work } from "./work.ts";
import { workHistory } from "./work-history.ts";
import { works } from "./works.ts";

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
  readonly engineeringFailures: EngineeringFailures;
  readonly ticketSituation: TicketSituation;
  readonly runSituation: RunSituation;
  readonly runHistory: RunHistory;
  readonly ownerResources: OwnerResources;
  readonly changeSituation: ChangeSituation;
  readonly readinessSituation: ReadinessSituation;
  readonly workSituation: WorkSituation;
}): { readonly views: Views; readonly unitReference: UnitReference } {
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
      read("engineering-failures.list", () => deps.engineeringFailures.list()),
    ]);
  const listed = (source: string | null) =>
    read("ticket-situation.list", () => ticketSituation.list({ source }));
  const known = (written: string) =>
    read("ticket-situation.read", () => ticketSituation.read({ ticket: written }));
  const worksIn = (state: "active" | "ended" | "needs-person", limit: number | null) =>
    read("work-situation.list", () => deps.workSituation.list({ state, limit }));
  const workOf = (unit: string) =>
    read("work-situation.read", () => deps.workSituation.read({ unit }));
  async function foundAndCited() {
    const all = await found();
    const units = [...new Set(unitsIn(all))];
    const cited = await Promise.all(units.map(async (unit) => [unit, await workOf(unit)] as const));
    return { found: all, cited: new Map(cited) };
  }
  /** Only the lists, which cost the same with one Work and with a hundred. */
  async function worksNow() {
    const [needsPerson, active, ended] = await Promise.all([
      worksIn("needs-person", null),
      worksIn("active", null),
      worksIn("ended", 10),
    ]);
    return { needsPerson, active, ended };
  }
  async function partsOfWork(unit: string) {
    const [situation, change, readiness, resources] = await Promise.all([
      workOf(unit),
      read("change-situation.read", () => deps.changeSituation.read({ unit })),
      read("readiness-situation.read", () => deps.readinessSituation.read({ unit })),
      read("owner-resources.read", () =>
        deps.ownerResources.read({ owner: { type: "work", unit } }),
      ),
    ]);
    const { ticket: named, currentRun: current } =
      situation?.kind === "known" ? situation : { ticket: null, currentRun: null };
    const [ticket, run] = await Promise.all([
      named ? known(named.id) : undefined,
      current === null
        ? undefined
        : read("run-situation.read", () => deps.runSituation.read({ run: current })),
    ]);
    return { unit, work: situation, change, readiness, resources, ticket, run };
  }
  const usage = () => read("provider-usage.view", () => providerUsage.view());
  return {
    views: {
      status: screen(
        () =>
          Promise.all([
            configurationNow(),
            definitionNow(),
            slots(),
            found(),
            listed(null),
            worksNow(),
          ]),
        status,
      ),
      problems: screen(foundAndCited, problems),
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
      works: ({ ended, limit }) =>
        screen(
          () => (ended ? worksIn("ended", limit + 1) : worksIn("active", null)),
          (answer, common) => works(answer, common, { ended, limit }),
        )(),
      async work({ unit }) {
        const answers = await partsOfWork(unit);
        if (answers.work?.kind === "unknown")
          return { kind: "unknown", text: "Não existe esse Trabalho." };
        return await screen(async () => answers, work)();
      },
      async workHistory({ unit }) {
        const answer = await read("run-history.read", () => deps.runHistory.read({ unit }));
        if (answer?.kind === "unknown-unit") {
          const text = "Nenhuma execução deste Trabalho começou, ou ele não existe.";
          return { kind: "unknown", text };
        }
        return await screen(async () => answer, workHistory)();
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
