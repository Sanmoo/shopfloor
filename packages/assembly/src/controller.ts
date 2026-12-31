import type { Installation } from "@factory/administration/module";
import type { Clock } from "@factory/shared/clock";
import { createLog, describe } from "@factory/shared/log";
import { exposedIn } from "./exposed.ts";
import { machineProblems } from "./machine.ts";
import { modules as ofTheRelease, type Modules } from "./modules.ts";
import { openModules, UnopenedDatabases, withDatabase } from "./opening.ts";
import { archiveRecords, createRecords } from "./records.ts";
import { configurationRefusals, databaseRefusal, situationRefusal, taken } from "./refusals.ts";
import { startServer } from "./server.ts";

/** 0: the stop was confirmed. 1: something broke, and to start again may solve it. 2: refused, and only the team can solve it. */
export type ExitCode = 0 | 1 | 2;

export type ControllerDeps = {
  readonly root: string;
  readonly release: string;
  readonly clock: Clock;
  readonly installation: Installation;
  /** One line, in the error output. */
  readonly write: (line: string) => void;
  /** The host asks for the stop. Until someone listens, that ends the process at once. */
  readonly onStop: (listener: () => void) => void;
  /** What nobody caught. */
  readonly onCrash: (listener: (error: unknown) => void) => void;
};

/** For each wait of the exit: a request that is stuck does not take the time of the modules. */
const longestWait = 10_000;

/** One life of the Controller, from the start until everything is closed. */
export async function runController(
  deps: ControllerDeps,
  modules: Modules = ofTheRelease,
): Promise<ExitCode> {
  const { root, release, clock, installation, write, onStop, onCrash } = deps;

  // Who answers first says the code: what fails during the exit does not change it.
  const { promise: ended, resolve: end } = Promise.withResolvers<ExitCode>();
  const logOf = (module: string) =>
    createLog(
      module,
      clock,
      (failure) => {
        log({ code: "storage-failed", reason: describe(failure) });
        end(1);
      },
      write,
    );
  const log = logOf("assembly");
  const crashed = (error: unknown): ExitCode => {
    log({ code: "controller-crashed", error });
    return 1;
  };
  const refuse = (reasons: readonly string[]): ExitCode => {
    reasons.forEach((reason) => write(reason));
    log({ code: "start-refused", reasons });
    return 2;
  };
  const failed = (error: unknown): ExitCode => {
    if (!(error instanceof UnopenedDatabases)) return crashed(error);
    const { databases } = error;
    const lost = databases.find(({ isDamaged }) => !isDamaged);
    if (lost === undefined) return refuse(databases.map(databaseRefusal));
    log({ code: "storage-failed", file: lost.file, reason: lost.reason });
    return 1;
  };

  /** Leaves `records/` as this Release needs it, or answers why it does not touch it. */
  async function prepareRecords(): Promise<string[]> {
    const situation = await installation.situation();
    const refusal = situationRefusal(situation, root);
    if (situation.kind === "own" || refusal.length > 0) return refusal;

    const refusals = configurationRefusals(await installation.declared());
    if (refusals.length > 0) return refusals;
    if (situation.kind === "other-closed") await archiveRecords(root, situation.archiveAs);
    await createRecords(root, modules.records, installation);
    return [];
  }

  async function live(): Promise<ExitCode> {
    log({ code: "controller-starting" });
    const socket = installation.socket();
    const unfit = await machineProblems(socket, modules);
    if (socket.kind === "root-too-long" || unfit.length > 0) return refuse(unfit);

    await using ending = new AsyncDisposableStack();
    const lock = await installation.lock("controller");
    if (lock.kind === "busy") {
      const { holder, pid } = lock;
      const reason = taken[holder](pid);
      if (holder === "controller") return refuse([reason]);
      write(reason);
      log({ code: "lock-busy", pid, reasons: [reason] });
      return 1;
    }
    // After everything else: nobody opens a database that is still open here.
    ending.defer(() => lock.release());

    const refusals = await prepareRecords();
    if (refusals.length > 0) return refuse(refusals);

    const context = {
      root,
      release,
      mode: "controller",
      clock,
      logOf,
      exit: () => end(0),
    } as const;
    const created = await openModules(modules, context, ending);
    // Before `recover`, which already writes that this start happened: a refused one would look like a fall.
    // It is the first reading of the applied Definition, which may be where its database turns out to be damaged.
    const lacking = await withDatabase(root, "definition", () =>
      created.execution.appliedDefinitionChecks(),
    );
    if (lacking.length > 0) return refuse(lacking);

    const all = Object.entries(created);
    for (const [name, module] of all) await withDatabase(root, name, () => module.recover());
    onStop(() => created.administration.stopRequested());
    const limit = () => clock.sleep(longestWait);
    ending.defer(async () => {
      const stopped = all.toReversed().map(([, module]) => module.stop().catch(crashed));
      await Promise.race([Promise.all(stopped), limit()]);
    });
    for (const [, module] of all) module.start();
    const server = await startServer({
      socket: socket.path,
      release,
      log,
      find: (name) => exposedIn(created, modules.exposed, name),
    });
    ending.defer(() => server.close(limit()));
    log({ code: "controller-started" });
    return await ended;
  }

  const { promise: crash, resolve: leave } = Promise.withResolvers<void>();
  onCrash((error) => {
    end(crashed(error));
    leave();
  });
  await Promise.race([crash, live().then(end, (error: unknown) => end(failed(error)))]);
  return await ended;
}
