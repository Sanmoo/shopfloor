import { administrationFailuresStandIn } from "@factory/administration/api-test/administration-failures";
import { configurationViewStandIn } from "@factory/administration/api-test/configuration-view";
import { installationPreparationStandIn } from "@factory/administration/api-test/installation-preparation";
import { installationViewStandIn } from "@factory/administration/api-test/installation-view";
import { timeZoneStandIn } from "@factory/administration/api-test/time-zone";
import { runCli } from "@factory/cli/module";
import { definitionStatusStandIn } from "@factory/definition/api-test/definition-status";
import { engineeringFailuresStandIn } from "@factory/engineering/api-test/engineering-failures";
import { executionFailuresStandIn } from "@factory/execution/api-test/execution-failures";
import { createQueries } from "@factory/queries/module";
import { resourceAttentionStandIn } from "@factory/resources/api-test/resource-attention";
import { resourceFailuresStandIn } from "@factory/resources/api-test/resource-failures";
import { slotOccupationStandIn } from "@factory/resources/api-test/slot-occupation";
import {
  failureMoments,
  steeringFailuresStandIn,
} from "@factory/steering/api-test/steering-failures";
import { ticketSituationStandIn } from "@factory/steering/api-test/ticket-situation";
import { sampleWorks, workSituationStandIn } from "@factory/steering/api-test/work-situation";
import { expect, test } from "vitest";

type Deps = Parameters<typeof createQueries>[0];

const since = "2026-12-26T10:00:00.000Z";

/** What `factory status` and `factory problem` give to copy, with something in every place that has a line. */
async function given(): Promise<readonly string[]> {
  const contracts = {
    administrationFailures: administrationFailuresStandIn(),
    configurationView: configurationViewStandIn(),
    definitionStatus: definitionStatusStandIn(),
    engineeringFailures: engineeringFailuresStandIn(),
    executionFailures: executionFailuresStandIn(),
    installationView: installationViewStandIn(),
    resourceAttention: resourceAttentionStandIn(),
    resourceFailures: resourceFailuresStandIn(),
    slotOccupation: slotOccupationStandIn(),
    steeringFailures: steeringFailuresStandIn(),
    ticketSituation: ticketSituationStandIn(),
    timeZone: timeZoneStandIn(),
    workSituation: workSituationStandIn(),
  };
  const { definitionStatus, resourceAttention, steeringFailures, workSituation } = contracts;
  contracts.installationView.controller = { state: "stopped", end: null, at: null };
  const source = { source: "acme/definition", triedAt: since, commit: null, lastReadAt: null };
  definitionStatus.source = { ...source, problem: "O `git` não terminou." };
  const message = { message: "Uma Sandbox pode continuar ligada.", action: "Encerre-a.", since };
  const target = { type: "resource", id: "5c1e7f0a-3b52-4a7e-9d0c-6f1b2e8a4d10" } as const;
  resourceAttention.kept = [
    { ...message, code: "sandbox-cessation-unconfirmed", owner: null, target },
  ];
  steeringFailures.kept = {
    failures: [],
    ...failureMoments["a step stopped"],
    ...failureMoments["GitHub refused an effect"],
    ...failureMoments["the ticket is damaged"],
  };
  const { active, ended } = sampleWorks;
  const queue = Array.from({ length: 11 }, () => active[0]!);
  // More of each than what the screen shows.
  const lists = { ...sampleWorks, active: [...active, ...queue], ended: [...ended, ...ended] };
  Object.assign(workSituation.lists, lists);

  // The other contracts are of other views.
  const deps = { log: () => undefined, ...contracts } as Partial<Deps> as Deps;
  const { views } = createQueries(deps);
  const begun = await views.status();
  // What a Definition in force asks for, which cannot be together with the lack of one.
  const commit = "1".repeat(40);
  definitionStatus.applied = {
    version: `acme/definition@${commit}`,
    commit,
    appliedAt: since,
    author: "ana",
    intact: false,
  };
  const shown = [begun, await views.status(), await views.problems()];
  return shown.flatMap(({ view }) =>
    view.blocks.flatMap((block) => {
      if (block.kind === "table") return block.rows.flatMap(({ next }) => next);
      if (block.kind === "facts") return block.items.flatMap(({ next }) => next);
      return block.kind === "note"
        ? [...block.text.matchAll(/`(factory .+?)`/g)].map((m) => m[1]!)
        : [];
    }),
  );
}

test("the CLI takes every line that the status and the problems give to copy", async () => {
  const lines = [...new Set(await given())].filter((line) => line.startsWith("factory "));
  const refused: string[] = [];
  for (const line of lines) {
    // As the shell reads it, with a number in the place that asks for one.
    const args = line.replace("<n>", "300").replaceAll("'", "").split(" ").slice(1);
    let isOpened = false;
    const ended = await runCli({
      args,
      root: "/srv/factory",
      release: "0.1.0",
      author: "ops",
      folder: () => "/home/ops",
      preparation: installationPreparationStandIn(107),
      async open() {
        isOpened = true;
        return { kind: "busy", pid: 1 };
      },
      out: () => undefined,
      err: () => undefined,
      widths: { out: null, err: null },
    });
    if (!isOpened && ended.kind !== "run") refused.push(line);
  }
  expect(refused).toEqual([]);
  // One of each form, and of each Work.
  expect(lines).toHaveLength(16);
});
