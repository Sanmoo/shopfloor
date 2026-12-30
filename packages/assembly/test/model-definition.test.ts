import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { configurationHoldStandIn } from "@factory/administration/api-test/configuration-hold";
import { epochStandIn } from "@factory/administration/api-test/epoch";
import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { reservedReferencesStandIn } from "@factory/administration/api-test/reserved-references";
import { sandboxProvidersStandIn } from "@factory/administration/api-test/sandbox-providers";
import { trustSourceStandIn } from "@factory/administration/api-test/trust-source";
import { createDefinition, createRecords } from "@factory/definition/module";
import { sourceInMemory } from "@factory/definition/test/doubles/source";
import { resourceChangesStandIn } from "@factory/resources/api-test/resource-changes";
import { slotChangesStandIn } from "@factory/resources/api-test/slot-changes";
import * as resources from "@factory/resources/module";
import { controlledClock } from "@factory/shared/controlled-clock";
import type { GitHub } from "@factory/shared/github";
import { expect, test } from "vitest";

const folder = join(import.meta.dirname, "../../../model-definition");

test("the Definition that goes in the Release is valid, without any error or warning", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "assembly-"));
  t.onTestFinished(() => rm(root, { recursive: true }));
  const directory = join(root, "definition");
  createRecords(directory);

  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const paths = entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
  const read = async (path: string) =>
    [relative(folder, path), { content: await readFile(path) }] as const;
  const commit = "a".repeat(40);
  const source = sourceInMemory({
    tips: { main: commit },
    commits: { [commit]: Object.fromEntries(await Promise.all(paths.map(read))) },
    problem: null,
    wait: async () => {},
  });

  const trustSource = trustSourceStandIn();
  trustSource.values = {
    revision: 1,
    source: "acme/factory-definition",
    branch: "main",
    apply: "explicit",
  };
  const reservedReferences = reservedReferencesStandIn();
  reservedReferences.values = { references: ["github-app.pem"] };
  const shared = {
    clock: controlledClock("2026-12-30T10:00:00.000Z"),
    log: () => {},
    epoch: epochStandIn(),
    operatingCondition: operatingConditionStandIn(),
    configurationHold: configurationHoldStandIn(),
    reservedReferences,
  };
  const definition = await createDefinition(
    {
      ...shared,
      directory,
      // Nobody asks it: the source is the double.
      github: {} as GitHub,
      trustSource,
      candidateValidation: {
        resources: { validate: (asked) => ofResources.candidateValidation.validate(asked) },
      },
      liveBindings: {},
    },
    { source },
  );
  t.onTestFinished(() => definition.close());
  const ofResourcesIn = join(root, "resources");
  resources.createRecords(ofResourcesIn);
  const ofResources = await resources.createResources({
    ...shared,
    directory: ofResourcesIn,
    credentials: root,
    sandboxPrograms: root,
    sandboxProviders: sandboxProvidersStandIn(),
    definitionContent: definition.definitionContent,
    slotChanges: slotChangesStandIn(),
    resourceChanges: { execution: resourceChangesStandIn(), engineering: resourceChangesStandIn() },
  });
  t.onTestFinished(() => ofResources.close());

  expect(await definition.definitionApplication.check({ commit: null })).toMatchObject({
    kind: "valid",
    commit,
    diagnostics: [],
  });
});
