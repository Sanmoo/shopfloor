import { configurationApplicationStandIn } from "@factory/administration/api-test/configuration-application";
import { epochStandIn } from "@factory/administration/api-test/epoch";
import { installationControlStandIn } from "@factory/administration/api-test/installation-control";
import { installationPreparationStandIn } from "@factory/administration/api-test/installation-preparation";
import { definitionApplicationStandIn } from "@factory/definition/api-test/definition-application";
import { changeExportStandIn } from "@factory/engineering/api-test/change-export";
import { runSessionsStandIn } from "@factory/execution/api-test/run-sessions";
import { unitReferenceStandIn } from "@factory/queries/api-test/unit-reference";
import { viewsStandIn } from "@factory/queries/api-test/views";
import { resourceActsStandIn } from "@factory/resources/api-test/resource-acts";
import { ticketCommandsStandIn } from "@factory/steering/api-test/ticket-commands";
import { runCli, type CliDeps, type Contracts, type Opened } from "../src/module.ts";

/** An Installation of the Release 0.1.0, and what a person sees of each line. */
export function installation() {
  const configurationApplication = configurationApplicationStandIn();
  const installationControl = installationControlStandIn();
  const definitionApplication = definitionApplicationStandIn();
  const resourceActs = resourceActsStandIn();
  const runSessions = runSessionsStandIn();
  const ticketCommands = ticketCommandsStandIn();
  const views = viewsStandIn();
  const unitReference = unitReferenceStandIn();
  const changeExport = changeExportStandIn();
  const contracts: Contracts = {
    epoch: epochStandIn(),
    views,
    unitReference,
    configurationApplication,
    definitionApplication,
    installationControl,
    resourceActs,
    runSessions,
    ticketCommands,
    changeExport,
  };
  /** What `open` was asked, and how many of them are still open. */
  const asked: Parameters<CliDeps["open"]>[0][] = [];
  const state = { stillOpen: 0 };
  /** What the line, or the last one, said until now. */
  const said = { out: "", err: "" };

  /** `line`: as it is typed, without quotes, or its arguments. `change`: what is not as in an Installation that works.
   *  `opened`: in the place of the contracts. */
  async function run(
    line: string | readonly string[],
    change: Partial<CliDeps> & { opened?: Opened; contracts?: Partial<Contracts> } = {},
  ) {
    const { opened, contracts: changed, ...deps } = change;
    Object.assign(said, { out: "", err: "" });
    const ended = await runCli({
      args: typeof line === "string" ? line.split(" ").slice(1) : line,
      root: "/srv/factory",
      release: "0.1.0",
      author: "ops",
      folder: () => "/home/ops",
      preparation: installationPreparationStandIn(107),
      async open(request) {
        asked.push(request);
        if (opened) return opened;
        state.stillOpen += 1;
        const close = async () => void (state.stillOpen -= 1);
        return { kind: "open", contracts: { ...contracts, ...changed }, close };
      },
      out: (text) => (said.out += `${text}\n`),
      err: (text) => (said.err += `${text}\n`),
      widths: { out: null, err: null },
      ...deps,
    });
    return { ...ended, ...said };
  }
  return {
    configurationApplication,
    definitionApplication,
    installationControl,
    resourceActs,
    runSessions,
    ticketCommands,
    changeExport,
    views,
    unitReference,
    asked,
    state,
    said,
    run,
  };
}
