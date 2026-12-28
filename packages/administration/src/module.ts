import { join } from "node:path";
import { textOf, type Clock } from "@factory/shared/clock";
import { checkConfiguration } from "./adapters/configuration.ts";
import { installationFolder } from "./adapters/installation-folder.ts";
import { installationLock } from "./adapters/installation-lock.ts";
import type { InstallationPreparation } from "./api/installation-preparation.ts";
import type { Problem } from "./api/types.ts";
import { takeLock, type LockAnswer } from "./application/lock.ts";
import type { InstallationAdapters } from "./application/ports.ts";
import { createPreparation, type Socket } from "./application/preparation.ts";
import { newState, situationOf, stateFile, type Situation } from "./domain/situation.ts";

export type { Situation };

export type Installation = {
  preparation: InstallationPreparation;
  /** Where the socket of the CLI goes. */
  socket(): Socket;
  /** One process at a time acts for the Installation. A live Controller: `busy` at once. A CLI: waits for it, up to 30 s for the
   *  Controller and 5 s for another CLI. `release` gives it back, and so does the end of the process. */
  lock(holder: "controller" | "cli"): Promise<LockAnswer>;
  /** Whose records are these. Opens no database. Only with the lock. */
  situation(): Promise<Situation>;
  /** The own validation of `config.yaml`, without validators and without records. */
  declared(): Promise<
    | { readonly kind: "valid" }
    | { readonly kind: "refused"; readonly problems: readonly Problem[] }
    | { readonly kind: "unreadable"; readonly reason: string }
  >;
  /** Writes the `state.json` of new records, in the folder that the assembly is building. */
  writeState(directory: string): Promise<void>;
};

/** The longest path that Linux accepts for a socket. */
const maxSocketBytes = 107;

export function openInstallation(
  deps: { readonly root: string; readonly release: string; readonly clock: Clock },
  adapters: Partial<InstallationAdapters> = {},
): Installation {
  const { root, release, clock } = deps;
  const { folder = installationFolder, lock = installationLock(root) } = adapters;
  const path = join(root, "run", "controller.sock");
  const socketBytes = Buffer.byteLength(path);
  const socket: Socket =
    socketBytes <= maxSocketBytes ? { kind: "fits", path } : { kind: "root-too-long", socketBytes };
  return {
    preparation: createPreparation(root, socket, folder),
    socket: () => socket,
    lock: (holder) => takeLock(holder, lock, clock),
    async situation() {
      const hasRecords = await folder.has(join(root, "records"));
      return situationOf(hasRecords ? await folder.read(join(root, stateFile)) : null, release);
    },
    async declared() {
      const found = await folder.read(join(root, "config.yaml"));
      if (found.kind === "unreadable") return found;
      const { problems } = checkConfiguration(found.content);
      return problems.length === 0 ? { kind: "valid" } : { kind: "refused", problems };
    },
    writeState: (directory) =>
      folder.write(join(directory, "state.json"), newState(release, textOf(clock.now()))),
  };
}
