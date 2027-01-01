import type { ConfigurationApplication } from "@factory/administration/api/configuration-application";
import type { Epoch } from "@factory/administration/api/epoch";
import type { InstallationControl } from "@factory/administration/api/installation-control";
import type { InstallationPreparation } from "@factory/administration/api/installation-preparation";
import type { Problem } from "@factory/administration/api/types";
import type { DefinitionApplication } from "@factory/definition/api/definition-application";
import type { ChangeExport } from "@factory/engineering/api/change-export";
import type { RunSessions } from "@factory/execution/api/run-sessions";
import type { Block } from "@factory/queries/api/types";
import type { UnitReference } from "@factory/queries/api/unit-reference";
import type { Views } from "@factory/queries/api/views";
import type { ResourceActs } from "@factory/resources/api/resource-acts";
import type { TicketCommands } from "@factory/steering/api/ticket-commands";

/** What a line asks of the Installation. The assembly checks it against the situation of the records, before opening a database. */
export type Need = "read" | "act" | "records" | "check-configuration" | "apply-configuration";

export type Contracts = {
  readonly views: Views;
  readonly unitReference: UnitReference;
  readonly epoch: Epoch;
  readonly configurationApplication: ConfigurationApplication;
  readonly definitionApplication: DefinitionApplication;
  readonly installationControl: InstallationControl;
  readonly resourceActs: ResourceActs;
  readonly runSessions: RunSessions;
  readonly ticketCommands: TicketCommands;
  readonly changeExport: ChangeExport;
};

export type Opened =
  | { readonly kind: "open"; readonly contracts: Contracts; close(): Promise<void> }
  /** There are no records of this Release to compare with: only the file was checked. `archives`: there are ended records of another
   *  Release. */
  | {
      readonly kind: "declared";
      readonly archives: boolean;
      readonly answer:
        | { readonly kind: "valid" }
        | { readonly kind: "refused"; readonly problems: readonly Problem[] }
        | { readonly kind: "missing"; readonly reason: string }
        | { readonly kind: "unreadable"; readonly reason: string };
    }
  | { readonly kind: "machine-refused"; readonly reasons: readonly string[] }
  /** Nothing was sent, and nothing was done. */
  | { readonly kind: "controller-silent" | "busy"; readonly pid: number }
  | { readonly kind: "no-records"; readonly hasConfiguration: boolean }
  | { readonly kind: "own-closed"; readonly closedAt: string }
  | { readonly kind: "other-closed"; readonly release: string; readonly archiveAs: string }
  | { readonly kind: "other-open"; readonly release: string }
  | { readonly kind: "unreadable"; readonly file: string; readonly reason: string }
  | { readonly kind: "database"; readonly file: string; readonly reason: string }
  /** A full disk or a folder without permission, for example, which may pass. `hasCreated`: `apply-configuration` had already created
   *  the records. If not, nothing was done. */
  | { readonly kind: "storage-failed"; readonly reason: string; readonly hasCreated: boolean };

/** The assembly throws it in the place of an answer that did not come through the socket. In `timed-out`, `dropped` and `failed`, what
 *  was asked may have been done. */
export class NoAnswer extends Error {
  readonly reason: "timed-out" | "dropped" | "failed" | "not-exposed" | "other-release";
  /** The one of the Controller, with `other-release`. */
  readonly release: string | null;
  constructor(reason: NoAnswer["reason"], release: string | null = null, options?: ErrorOptions) {
    super(`the Controller gave no answer: ${reason}`, options);
    this.reason = reason;
    this.release = release;
  }
}

export type CliDeps = {
  /** What comes after `factory`. */
  readonly args: readonly string[];
  /** The folder of the Installation, whole. */
  readonly root: string;
  readonly release: string;
  /** The user of the system that runs the CLI. */
  readonly author: string;
  /** The current one, for relative paths. Throws if someone erased it: only who needs it asks. */
  readonly folder: () => string;
  /** Works without opening the Installation. */
  readonly preparation: InstallationPreparation;
  /** At most once for each line. `seconds`: the deadline of each call through the socket. */
  open(request: { readonly needs: Need; readonly seconds: number }): Promise<Opened>;
  /** Whole lines, without the last line break. `out`: what a context answered. `err`: what is of the CLI. */
  out(text: string): void;
  err(text: string): void;
  /** Of the window of each one. null: it goes to a file or to a program. */
  readonly widths: { readonly out: number | null; readonly err: number | null };
};

/** 0: what was asked holds. 1: a defect of the CLI, or a failure of the storage. 2: refused, and the same line would be again. 3: not now, and nothing changed. 4: nobody
 *  knows, and the line with the same identity tells. */
export type ExitCode = 0 | 1 | 2 | 3 | 4;

/** What a line says at its end. */
export type Reply = { readonly code: ExitCode; readonly blocks: readonly Block[] };
