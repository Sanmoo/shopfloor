import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { ConfigurationValidation } from "@factory/administration/api/configuration-validation";
import type { ConfigurationHold } from "@factory/administration/api/configuration-hold";
import type { Epoch } from "@factory/administration/api/epoch";
import type { InstallationChanges } from "@factory/administration/api/installation-changes";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { RecordsClosure } from "@factory/administration/api/records-closure";
import type { ReservedReferences } from "@factory/administration/api/reserved-references";
import type { SafeStop } from "@factory/administration/api/safe-stop";
import type { SandboxProviders } from "@factory/administration/api/sandbox-providers";
import type { CandidateValidation } from "@factory/definition/api/candidate-validation";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import { type Clock, textOf } from "@factory/shared/clock";
import type { Log } from "@factory/shared/log";
import {
  createDatabase,
  databaseVersion,
  migrateDatabase,
  openDatabase,
  type Database,
} from "@factory/shared/sqlite";
import { failures, startWorkLoop } from "@factory/shared/work-loop";
import { constructionFilesFrom, sha256 } from "./adapters/construction-files.ts";
import { credentialFilesIn } from "./adapters/credential-files.ts";
import { endOfText } from "./adapters/end-of-text.ts";
import { createLizard } from "./adapters/lizard/provider.ts";
import {
  executionCapacityIn,
  grantsIn,
  imagesIn,
  markIn,
  receiptsIn,
  resourcesIn,
  steps,
} from "./adapters/records.ts";
import { transfersIn } from "./adapters/transfers.ts";
import { createWithin } from "./adapters/within.ts";
import type { AccessGrants } from "./api/access-grants.ts";
import type { DeclarationCheck } from "./api/declaration-check.ts";
import type { PreservationDiscard } from "./api/preservation-discard.ts";
import type { ImageList } from "./api/image-list.ts";
import type { Images } from "./api/images.ts";
import type { OwnerResources } from "./api/owner-resources.ts";
import type { ResourceActs } from "./api/resource-acts.ts";
import type { ResourceAttention } from "./api/resource-attention.ts";
import type { ResourceChanges } from "./api/resource-changes.ts";
import type { ResourceFailures } from "./api/resource-failures.ts";
import type { SandboxOperation } from "./api/sandbox-operation.ts";
import type { SandboxPreservation } from "./api/sandbox-preservation.ts";
import type { SandboxSituation } from "./api/sandbox-situation.ts";
import type { Sandboxes } from "./api/sandboxes.ts";
import type { SlotChanges } from "./api/slot-changes.ts";
import type { SlotOccupation } from "./api/slot-occupation.ts";
import type { Slots } from "./api/slots.ts";
import { createAccessGrants } from "./application/access-grants.ts";
import type { CredentialFiles } from "./application/credential-files.ts";
import { declarationCheck } from "./application/declaration-check.ts";
import { createParticipation } from "./application/participation.ts";
import { createPreservationDiscard } from "./application/preservation-discard.ts";
import { createReadObject } from "./application/image-object.ts";
import {
  createCarried,
  createImageWork,
  createSettled,
  isOfImage,
  objectOfImage,
} from "./application/image-work.ts";
import { createImages } from "./application/images.ts";
import { createReadings } from "./application/readings.ts";
import type { Repository } from "./application/repositories.ts";
import { createResourceActs } from "./application/resource-acts.ts";
import { createResourceWork, objectOf } from "./application/resource-work.ts";
import { createSandboxOperation } from "./application/sandbox-operation.ts";
import type { SandboxProvider } from "./application/sandbox-provider.ts";
import { createSandboxPreservation } from "./application/sandbox-preservation.ts";
import { createSandboxSituation } from "./application/sandbox-situation.ts";
import { createSandboxes } from "./application/sandboxes.ts";
import { createSlotEnd } from "./application/slot-end.ts";
import { createSlots } from "./application/slots.ts";
import type { SoundFile } from "./domain/recipe.ts";

const databaseIn = (directory: string) => join(directory, "records.db");

export function createRecords(directory: string): void {
  mkdirSync(directory, { mode: 0o700 });
  createDatabase(databaseIn(directory), steps);
}

export function migrateRecords(directory: string): void {
  migrateDatabase(databaseIn(directory), steps);
}

export function recordsVersion(directory: string): { found: number; expected: number } {
  return { found: databaseVersion(databaseIn(directory)), expected: steps.length };
}

export type Lifecycle = {
  recover(): Promise<void>;
  start(): void;
  stop(): Promise<void>;
  close(): void;
};

export type Deps = {
  /** `records/resources`. */
  directory: string;
  /** The folder of the credential files. */
  credentials: string;
  /** The folder that has `linux-amd64/factory-sandbox`. */
  sandboxPrograms: string;
  clock: Clock;
  log: Log;
  operatingCondition: OperatingCondition;
  configurationHold: ConfigurationHold;
  sandboxProviders: SandboxProviders;
  reservedReferences: ReservedReferences;
  epoch: Epoch;
  definitionContent: DefinitionContent;
  /** Of Steering. */
  slotChanges: SlotChanges;
  resourceChanges: { execution: ResourceChanges; engineering: ResourceChanges };
};

export type Adapters = {
  openDatabase(): Database;
  providers: { lizard: SandboxProvider };
  credentialFiles: CredentialFiles;
};

export type ResourcesModule = {
  accessGrants: AccessGrants;
  declarationCheck: DeclarationCheck;
  preservationDiscard: PreservationDiscard;
  imageList: ImageList;
  images: Images;
  ownerResources: OwnerResources;
  resourceActs: ResourceActs;
  resourceAttention: ResourceAttention;
  resourceFailures: ResourceFailures;
  sandboxes: Sandboxes;
  sandboxOperation: SandboxOperation;
  sandboxPreservation: SandboxPreservation;
  sandboxSituation: SandboxSituation;
  slotOccupation: SlotOccupation;
  slots: Slots;
  // What Administration asks.
  configurationValidation: ConfigurationValidation;
  installationChanges: InstallationChanges;
  safeStop: SafeStop;
  recordsClosure: RecordsClosure;
  // What Definition asks.
  candidateValidation: CandidateValidation;
};

const damagedIn = (what: string, records: Pick<Repository<unknown>, "all">) =>
  records.all().flatMap((found) => ("damaged" in found ? { what, id: found.id } : []));

export async function createResources(
  deps: Deps,
  adapters: Partial<Adapters> = {},
): Promise<ResourcesModule & Lifecycle> {
  const { directory, credentials, sandboxPrograms, clock, log } = deps;
  const {
    openDatabase: open = () => openDatabase(databaseIn(directory), steps),
    credentialFiles = credentialFilesIn(credentials, log),
  } = adapters;
  const program = join(sandboxPrograms, "linux-amd64/factory-sandbox");
  const database = open();
  // Last of all: it changes the whole process until `close`, and after it nothing may fail here.
  const { lizard } = adapters.providers ?? {
    lizard: createLizard({ clock, log, program }),
  };
  const records = {
    capacity: executionCapacityIn(database),
    images: imagesIn(database, clock),
    resources: resourcesIn(database, clock),
  };
  const grants = grantsIn(database, clock);
  const transfers = transfersIn(join(directory, "transfers"));
  const now = () => textOf(clock.now());
  const reportSilence = (resource: string, detail: string) =>
    log({ code: "sandbox-silent", resource, detail });
  const slotEnd = createSlotEnd({
    ...deps,
    ...records,
    now,
    reportLostHint: (error) => log({ code: "slot-changes-failed", error }),
  });
  const work = createResourceWork({
    ...deps,
    ...records,
    slotEnd,
    within: createWithin(clock),
    credentialFiles,
    providers: { lizard },
    mark: () => markIn(database),
    now,
    reportSilence,
  });
  const shared = {
    ...deps,
    ...records,
    constructionFiles: constructionFilesFrom(program),
    declarations: new Map<string, readonly SoundFile[]>(),
    carried: createCarried(records),
    settled: createSettled(records),
    readObject: createReadObject(work.reachAccount),
  };
  const imageWork = createImageWork({
    ...shared,
    linkOf: work.linkOf,
    readInstance: work.readInstance,
    reachAccount: work.reachAccount,
    endOfText,
    transfers,
    mark: () => markIn(database),
    newId: randomUUID,
    now,
    reportStop: (image, detail) => log({ code: "image-step-stopped", image, detail }),
  });
  let loop: ReturnType<typeof startWorkLoop> | undefined;
  const wake = (id: string) => loop?.wake(objectOf(id));
  return {
    accessGrants: createAccessGrants({ ...deps, grants, credentialFiles }),
    ...createReadings({ ...deps, ...records, carried: shared.carried, now }),
    resourceActs: createResourceActs({
      ...deps,
      ...records,
      receipts: receiptsIn(database),
      now,
      wake,
    }),
    resourceFailures: {
      list: async () => ({
        kind: "read",
        failures: failures(database),
        unreadable: [
          ...damagedIn("a Sandbox", records.resources),
          ...damagedIn("a Imagem", records.images),
          ...damagedIn("a Concessão", grants),
        ],
      }),
    },
    declarationCheck,
    preservationDiscard: createPreservationDiscard({ ...records, now, wake }),
    images: createImages({ ...shared, now, sha256, wake: (id) => loop?.wake(objectOfImage(id)) }),
    sandboxes: createSandboxes({ ...deps, ...records, newId: randomUUID, now, wake }),
    sandboxOperation: createSandboxOperation({
      ...records,
      link: work.link,
      transfers,
      reportSilence,
    }),
    sandboxPreservation: createSandboxPreservation({ ...records, now, wake }),
    sandboxSituation: createSandboxSituation({ ...records, look: work.look, wake }),
    slots: createSlots({ ...deps, ...records, slotEnd, now, wake }),
    ...createParticipation({
      ...deps,
      ...records,
      grants,
      slotEnd,
      wakeAll: () => loop?.wake(),
    }),
    async recover() {
      await transfers.empty();
      // What a fall left is in the records, and the loop goes on from there.
      work.beginReadings();
    },
    start() {
      loop = startWorkLoop({
        objects: () => [...work.objects(), ...imageWork.objects()],
        plan: (object) => (isOfImage(object) ? imageWork : work).plan(object),
        database,
        clock,
        log,
      });
    },
    stop: async () => await loop?.stop(),
    close() {
      lizard.close().catch((error: unknown) => log({ code: "provider-close-failed", error }));
      database.close();
    },
  };
}
