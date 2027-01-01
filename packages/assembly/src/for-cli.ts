import { join } from "node:path";
import type { Situation } from "@factory/administration/module";
import { type Contracts, type Need, type Opened, usedFunctions } from "@factory/cli/module";
import { createLog } from "@factory/shared/log";
import { callController, isAttending } from "./client.ts";
import type { ControllerDeps } from "./controller.ts";
import { contractsOf, exposedIn } from "./exposed.ts";
import { lockProblems, machineProblems } from "./machine.ts";
import type { Modules } from "./modules.ts";
import {
  isMissing,
  isStorageFailure,
  openModules,
  UnopenedDatabases,
  type Unopened,
} from "./opening.ts";
import { createRecords } from "./records.ts";

/** For who writes outside the Installation, and would leave half of it there. A signal only calls `stop`, which makes `write` fail and clean
 *  up; then the process ends by that signal, as without this. */
async function cleanWhenKilled<Answer>(
  write: () => Promise<Answer>,
  stop: () => Promise<void>,
): Promise<Answer> {
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  let received: NodeJS.Signals | undefined;
  // Also for the next ones: who closes a terminal sends two SIGHUP at once, its own and the one of the shell.
  const listener = (signal: NodeJS.Signals) => {
    received = signal;
    // If it fails, `write` goes on to its end.
    stop().catch(() => undefined);
  };
  const ignore = () => signals.forEach((signal) => process.off(signal, listener));
  signals.forEach((signal) => process.on(signal, listener));
  try {
    return await write();
  } catch (error) {
    ignore();
    if (received) process.kill(process.pid, received);
    throw error;
  } finally {
    ignore();
  }
}

/** The contracts of the Controller, if there is one, or of modules created here, which no Controller shares: until `close`, this
 *  process has the lock. `seconds`: the deadline of each call to the Controller. */
export async function openForCli(
  deps: Omit<ControllerDeps, "onStop" | "onCrash">,
  { needs, seconds }: { readonly needs: Need; readonly seconds: number },
  given?: Modules,
): Promise<Opened> {
  const { root, release, clock, installation, write } = deps;
  const exposed = given?.exposed ?? usedFunctions;
  // Most of the time of a line would be to read the code of every module, and who asks the Controller uses none.
  const ofTheRelease = async () => given ?? (await import("./modules.ts")).modules;
  let hasCreated = false;

  async function throughSocket(pid: number): Promise<Opened> {
    const socket = installation.socket();
    const controller = socket.kind === "fits" && { socket: socket.path, release, clock };
    if (!controller || !(await isAttending(controller))) return { kind: "controller-silent", pid };
    const of = (name: string) => (argument: unknown) =>
      callController({ ...controller, seconds }, name, argument);
    return { kind: "open", contracts: contractsOf(exposed, of), close: async () => undefined };
  }

  async function declared(archives: boolean): Promise<Opened & { kind: "declared" }> {
    return { kind: "declared", archives, answer: await installation.declared() };
  }

  /** As the start of a Controller would. undefined: they are there. */
  async function refusalToCreate(): Promise<Opened | undefined> {
    const modules = await ofTheRelease();
    const reasons = await machineProblems(installation.socket(), modules);
    if (reasons.length > 0) return { kind: "machine-refused", reasons };
    const checked = await declared(false);
    if (checked.answer.kind !== "valid") return checked;
    try {
      await createRecords(root, modules.records, installation);
    } finally {
      // It may also fail with the folder already in its place.
      hasCreated = !isMissing(join(root, "records"));
    }
    return undefined;
  }

  /** Before any database opens. undefined: there are records that serve to what was asked. */
  async function refusalOf(situation: Situation): Promise<Opened | undefined> {
    switch (situation.kind) {
      case "own":
        return undefined;
      case "own-closed":
        return needs === "read" || needs === "records" ? undefined : situation;
      case "other-closed":
        return needs === "check-configuration" ? await declared(true) : situation;
      case "other-open":
      case "unreadable":
        return situation;
      case "no-records":
        if (needs === "check-configuration") return await declared(false);
        if (needs === "apply-configuration") return await refusalToCreate();
        return { ...situation, hasConfiguration: !isMissing(join(root, "config.yaml")) };
    }
  }

  async function ownModules(ending: AsyncDisposableStack): Promise<Contracts> {
    const lost: Unopened[] = [];
    const context = {
      root,
      release,
      mode: "cli",
      clock,
      // A failure of the storage ends a Controller, and not a query: the other modules may still answer.
      logOf: (module: string) => createLog(module, clock, () => undefined, write),
      exit: () => undefined,
    } as const;
    const lose = (database: Unopened) => void lost.push(database);
    const created = await openModules(
      await ofTheRelease(),
      context,
      ending,
      needs === "read" ? lose : undefined,
    );
    return contractsOf(exposed, (name) => {
      const absent = async () => {
        throw lost.length > 0 ? new UnopenedDatabases(lost) : new Error(`${name} is not exposed`);
      };
      const call = exposedIn(created, exposed, name) ?? absent;
      if (name !== "change-export.exportCommits") return call;
      return (argument) =>
        cleanWhenKilled(
          () => call(argument),
          () => created.engineering.stop(),
        );
    });
  }

  async function opened(): Promise<Opened> {
    const reasons = await lockProblems();
    if (reasons.length > 0) return { kind: "machine-refused", reasons };
    const lock = await installation.lock("cli");
    if (lock.kind === "busy") {
      const { holder, pid } = lock;
      return holder === "cli" ? { kind: "busy", pid } : await throughSocket(pid);
    }
    await using ending = new AsyncDisposableStack();
    // After everything else: nobody opens a database that is still open here.
    ending.defer(() => lock.release());

    const refusal = await refusalOf(await installation.situation());
    if (refusal) return refusal;
    const contracts = await ownModules(ending);
    const open = ending.move();
    return { kind: "open", contracts, close: () => open.disposeAsync() };
  }

  try {
    return await opened();
  } catch (error) {
    if (isStorageFailure(error)) {
      return { kind: "storage-failed", reason: (error as Error).message, hasCreated };
    }
    if (!(error instanceof UnopenedDatabases)) throw error;
    const { file, reason } = error.databases[0]!;
    return { kind: "database", file, reason };
  }
}
