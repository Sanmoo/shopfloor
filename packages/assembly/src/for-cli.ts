import { join } from "node:path";
import type { Installation, Situation } from "@factory/administration/module";
import { createLog } from "@factory/shared/log";
import { callController, isAttending } from "./client.ts";
import type { ControllerDeps } from "./controller.ts";
import { contractsOf, exposedIn, type Contracts } from "./exposed.ts";
import { lockProblems, machineProblems } from "./machine.ts";
import { modules as ofTheRelease, type Modules } from "./modules.ts";
import { isMissing, openModules, UnopenedDatabases, type Unopened } from "./opening.ts";
import { createRecords } from "./records.ts";

/** What a line of the CLI asks of the Installation. */
export type Need = "read" | "act" | "records" | "check-configuration" | "apply-configuration";

export type Opened =
  | { readonly kind: "open"; readonly contracts: Contracts; close(): Promise<void> }
  /** There are no records of this Release to compare with: only the file was checked. `archives`: there are ended records of another
   *  Release. */
  | {
      readonly kind: "declared";
      readonly archives: boolean;
      readonly answer: Awaited<ReturnType<Installation["declared"]>>;
    }
  | { readonly kind: "machine-refused"; readonly reasons: readonly string[] }
  /** Nothing was sent, and nothing was done. */
  | { readonly kind: "controller-silent" | "busy"; readonly pid: number }
  | { readonly kind: "no-records"; readonly hasConfiguration: boolean }
  | { readonly kind: "database"; readonly file: string; readonly reason: string }
  | Exclude<Situation, { kind: "no-records" | "own" }>;

/** The contracts of the Controller, if there is one, or of modules created here, which no Controller shares: until `close`, this
 *  process has the lock. `seconds`: the deadline of each call to the Controller. */
export async function openForCli(
  deps: Omit<ControllerDeps, "onStop" | "onCrash">,
  { needs, seconds }: { readonly needs: Need; readonly seconds: number },
  modules: Modules = ofTheRelease,
): Promise<Opened> {
  const { root, release, clock, installation, write } = deps;
  const { exposed } = modules;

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
    const reasons = await machineProblems(installation.socket());
    if (reasons.length > 0) return { kind: "machine-refused", reasons };
    const checked = await declared(false);
    if (checked.answer.kind !== "valid") return checked;
    await createRecords(root, modules.records, installation);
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
      modules,
      context,
      ending,
      needs === "read" ? lose : undefined,
    );
    return contractsOf(exposed, (name) => {
      const absent = async () => {
        throw lost.length > 0 ? new UnopenedDatabases(lost) : new Error(`${name} is not exposed`);
      };
      return exposedIn(created, exposed, name) ?? absent;
    });
  }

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
  try {
    const contracts = await ownModules(ending);
    const opened = ending.move();
    return { kind: "open", contracts, close: () => opened.disposeAsync() };
  } catch (error) {
    if (!(error instanceof UnopenedDatabases)) throw error;
    const { file, reason } = error.databases[0]!;
    return { kind: "database", file, reason };
  }
}
