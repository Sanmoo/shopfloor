import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harnessSettingsStandIn } from "@factory/administration/api-test/harness-settings";
import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { definitionContentStandIn } from "@factory/definition/api-test/definition-content";
import { modelQueueStandIn } from "@factory/definition/api-test/model-queue";
import { accessGrantsStandIn } from "@factory/resources/api-test/access-grants";
import { imagesStandIn } from "@factory/resources/api-test/images";
import { sandboxOperationStandIn } from "@factory/resources/api-test/sandbox-operation";
import { sandboxSituationStandIn } from "@factory/resources/api-test/sandbox-situation";
import { sandboxesStandIn } from "@factory/resources/api-test/sandboxes";
import { controlledClock } from "@factory/shared/controlled-clock";
import { expect, test } from "vitest";
import { advanceAuthorizationStandIn } from "../../api-test/advance-authorization.ts";
import { changeAroundActivityStandIn } from "../../api-test/change-around-activity.ts";
import { changeToolsStandIn } from "../../api-test/change-tools.ts";
import { publishActivityStandIn } from "../../api-test/publish-activity.ts";
import { runEndingsStandIn } from "../../api-test/run-endings.ts";
import { runEventsStandIn } from "../../api-test/run-events.ts";
import { ticketReadingStandIn } from "../../api-test/ticket-reading.ts";
import {
  createExecution,
  createRecords,
  migrateRecords,
  recordsVersion,
} from "../../src/module.ts";

test("the records in a file open again, with what was set before", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "execution-"));
  t.onTestFinished(() => rm(folder, { recursive: true }));
  const directory = join(folder, "execution");
  createRecords(directory);
  expect((await stat(directory)).mode & 0o777).toBe(0o700);
  migrateRecords(directory);
  expect(recordsVersion(directory)).toEqual({ found: 1, expected: 1 });

  const open = async () => {
    const module = await createExecution({
      directory,
      clock: controlledClock("2026-12-30T10:00:00.000Z"),
      definitionContent: definitionContentStandIn(),
      operatingCondition: operatingConditionStandIn(),
      log: () => undefined,
      sandboxOperation: sandboxOperationStandIn(async () => ({ exitCode: 0 })),
      sandboxSituation: sandboxSituationStandIn(),
      accessGrants: accessGrantsStandIn(),
      modelQueue: modelQueueStandIn(),
      images: imagesStandIn(),
      sandboxes: sandboxesStandIn(),
      advanceAuthorization: { steering: advanceAuthorizationStandIn() },
      changeAroundActivity: { engineering: changeAroundActivityStandIn() },
      harnessSettings: harnessSettingsStandIn(),
      changeTools: { engineering: changeToolsStandIn() },
      publishActivity: { engineering: publishActivityStandIn() },
      ticketReading: { steering: ticketReadingStandIn() },
      runEvents: { steering: runEventsStandIn() },
      runEndings: { steering: runEndingsStandIn(), engineering: runEndingsStandIn() },
    });
    await module.recover();
    module.start();
    return module;
  };
  const order = { run: "r1", version: 1, level: "suspended" } as const;
  const before = await open();
  expect(await before.runControl.setLevel(order)).toEqual({ kind: "set" });
  await before.stop();
  before.close();
  await expect(before.runControl.setLevel(order)).rejects.toThrow("database is not open");

  const after = await open();
  t.onTestFinished(() => after.close());
  expect(await after.runControl.setLevel(order)).toEqual({ kind: "not-newer" });
});
