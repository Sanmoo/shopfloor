import type { Change, Look, Unsaved } from "../domain/change.ts";
import { closingsIn } from "../domain/agent-text.ts";
import type { StartedChange } from "../domain/delivery.ts";
import {
  type Came,
  cameOf,
  lookIn,
  nothing,
  openEpisodeIn,
  tipsOf,
  unsavedOf,
  withCame,
} from "../domain/episode.ts";
import {
  deliveryDamaged,
  deliveryTooLarge,
  type Fact,
  installationFull,
  sandboxSilent,
} from "../domain/fact.ts";
import { keptBy, type Received, type Tips } from "../domain/inspection.ts";
import { refusedWork, savedWork, withLossSeen, workIn } from "../domain/preservation.ts";
import type { BringTarget } from "./bring-target.ts";
import type { LocalRepositories, SandboxWorkspace } from "./ports.ts";
import type { ThreeSteps } from "./three-steps.ts";

/** Why the commits did not come. null: the repository of the unit did not come from GitHub yet, and nothing says that it will not. */
export type NotReceived = { readonly kind: "not-received"; readonly cause: Fact | null };

/** What the change is after the work in a sandbox was looked at, from what it is then. */
export type Decide = (change: StartedChange) => StartedChange;
type Where = { readonly unit: string; readonly sandbox: string };
type Remembered = {
  readonly decide: Decide;
  readonly unsaved: Unsaved;
  readonly unknown: string | null;
};

export const notReceived = (cause: Fact | null): NotReceived => ({ kind: "not-received", cause });
const causes: Readonly<Record<string, Fact>> = {
  silent: sandboxSilent,
  refused: sandboxSilent,
  full: installationFull,
  "too-large": deliveryTooLarge,
};

/** Brings what an agent left in a sandbox, and reads it here. */
export function createReceiving(deps: {
  readonly bringTarget: BringTarget;
  readonly repositories: Pick<
    LocalRepositories,
    "has" | "check" | "keepWhole" | "receive" | "commitsIn" | "faultsIn" | "messagesIn"
  >;
  readonly workspace: Pick<SandboxWorkspace, "take">;
  readonly threeSteps: ThreeSteps;
  /** Of the module. */
  readonly stopping: AbortSignal;
}) {
  const { repositories, workspace, threeSteps, stopping } = deps;

  /** The Installation has these commits, by a reference of each one, when the answer is `kept`. */
  async function receive(
    { unit, sandbox }: Where,
    change: StartedChange,
    commits: readonly string[],
    hurry: { readonly seconds?: number; readonly lastAt?: number } = {},
  ): Promise<{ readonly kind: "kept" } | NotReceived> {
    const { startCommit, identity } = change;
    const { number } = identity!;
    if (!repositories.has(number)) {
      const brought = await deps.bringTarget(unit);
      if (brought.kind !== "kept")
        return notReceived(brought.kind === "blocked" ? brought.fact : null);
    }
    const known = keptBy(change);
    const end = await threeSteps(async () => {
      // What the sandbox gives never has the reference of a commit that is behind the known ones.
      const missing: string[] = [];
      for (const commit of commits) {
        const { kind } = await repositories.keepWhole({ number, unit, commit, startCommit });
        if (kind === "missing") missing.push(commit);
        else if (kind !== "kept") return { kind };
      }
      if (missing.length === 0) return { kind: "kept" };
      const what = { number, unit, commits: missing, signal: stopping };
      return await repositories.receive(what, (into) =>
        workspace.take({ sandbox, commits: missing, known, into, seconds: hurry.seconds }),
      );
    }, hurry.lastAt);
    return end.kind === "kept"
      ? { kind: "kept" }
      : notReceived(causes[end.kind] ?? deliveryDamaged);
  }

  async function commitsIn(number: number, commit: string, ...without: readonly string[]) {
    const read = await repositories.commitsIn({ number, commit, without });
    if (read.kind === "failed") throw new Error(`the commits of ${commit} cannot be read`);
    return read;
  }

  /** The branch counts, if it has something that HEAD does not. What only the other has goes aside. */
  async function chosen(number: number, { head, branch }: Tips) {
    if (head === null || branch === null || head === branch)
      return { commit: (branch ?? head)!, other: null };
    const ofBranch = await commitsIn(number, branch, head);
    if (ofBranch.commits.length === 0) return { commit: head, other: null };
    const ofHead = await commitsIn(number, head, branch);
    return { commit: branch, other: ofHead.commits.length > 0 ? head : null };
  }

  /** What came. Reads only the Installation. */
  async function study({ identity, startCommit }: StartedChange, tips: Tips): Promise<Received> {
    const { number } = identity!;
    const { commit, other } = await chosen(number, tips);
    const { commits: own, isRelated } = await commitsIn(number, commit, startCommit);
    const faults = await repositories.faultsIn({ number, commit, without: startCommit });
    if (faults.kind === "failed") throw new Error(`the files of ${commit} cannot be read`);
    const aside =
      other === null
        ? null
        : { commit: other, isRelated: (await commitsIn(number, other, startCommit)).isRelated };
    const { emergencies, largeFiles } = faults;
    return { commit, isRelated, own, emergencies, largeFiles, aside };
  }

  /** What the agent wrote in the commits of a delivery that would close an issue. */
  async function closingsOf({ identity, startCommit }: StartedChange, commit: string) {
    const range = { number: identity!.number, commit, without: startCommit };
    const read = await repositories.messagesIn(range);
    if (read.kind === "failed") throw new Error(`the messages of ${commit} cannot be read`);
    return read.messages.flatMap((each) =>
      closingsIn(each.message).map((text) => ({ commit: each.commit, text })),
    );
  }

  /** Without what came with the code, and the agent only looked at. */
  async function madeIn(
    { identity, loose, versions }: StartedChange,
    given: string,
    tips: readonly string[],
  ) {
    const old = [...loose, ...versions.map(({ tip }) => tip)];
    const made: string[] = [];
    for (const tip of tips) {
      const { commits } = await commitsIn(identity!.number, tip, given, ...old);
      if (commits.length > 0) made.push(tip);
    }
    return made;
  }

  /** `look`: only with what came. `hasWorked`: since the last delivery that was accepted. */
  async function applied(change: StartedChange, look: Look, hasWorked: boolean): Promise<Decide> {
    const tips = tipsOf(look);
    if (tips.length === 0) return (current) => current;
    const { given, occurrence } = workIn(change, look.sandbox)!;
    // Another one may begin in the meantime, in another sandbox.
    const occurrenceIn = (current: Change) => workIn(current, look.sandbox)!.occurrence;
    const made = await madeIn(change, given, tips);
    if (!occurrence.mayModify)
      return (current) => refusedWork(current, occurrenceIn(current), made, look.emergency);
    const received = await study(change, look);
    return (current) => savedWork(current, occurrenceIn(current), received, made, hasWorked);
  }

  /** Whether all the commits of the record are here. The folder may be gone, or have come back from GitHub for another unit. `unknown`: one that may be. */
  async function recordIn(unit: string, change: StartedChange) {
    const { startCommit, identity } = change;
    const { number } = identity!;
    for (const commit of keptBy(change).filter((each) => each !== startCommit)) {
      const { kind } = repositories.has(number)
        ? await repositories.check({ number, unit, commit, startCommit })
        : { kind: "damaged" };
      if (kind !== "whole") return { isHere: false, unknown: kind === "damaged" ? null : commit };
    }
    return { isHere: true, unknown: null };
  }

  /** A fall may have come after the commits, and before their record. `unknown`: one that may be here, and has no reference. */
  async function alreadyHere(
    unit: string,
    { startCommit, identity }: StartedChange,
    { head, branch, emergency, commits: seen }: Look,
  ): Promise<Came & { readonly unknown: string | null }> {
    const { number } = identity!;
    const [tips, commits]: [string[], string[]] = [[], []];
    if (!repositories.has(number)) return { tips, commits, unknown: null };
    let unknown: string | null = null;
    async function find(commit: string): Promise<boolean> {
      const { kind } = await threeSteps(() =>
        repositories.keepWhole({ number, unit, commit, startCommit }),
      );
      if (kind === "kept") {
        tips.push(commit);
        commits.push(...(await commitsIn(number, commit, startCommit)).commits);
      } else if (kind !== "missing" && kind !== "damaged") unknown = commit;
      return kind === "kept" || unknown !== null;
    }
    for (const commit of new Set([emergency, head, branch]))
      if (commit !== null) await find(commit);
    // One that came by itself may be behind a tip that did not.
    for (const { commit } of seen) if (!commits.includes(commit) && (await find(commit))) break;
    return { tips, commits, unknown };
  }

  /**
   * What is known of the work in a sandbox that does not give it, or not all of it. `seen`: undefined when it does not say what it has now.
   * `hasWorked`: an agent, since the last delivery that was accepted. `unknown`: a commit that may be here. It is at risk, and not lost.
   */
  async function remembered(
    { unit, sandbox }: Where,
    change: StartedChange,
    { seen, hasWorked }: { readonly seen: Look | undefined; readonly hasWorked: boolean },
  ): Promise<Remembered> {
    const { isHere, unknown } = await recordIn(unit, change);
    const look = seen ?? lookIn(change, sandbox);
    if (look === undefined) {
      const isSafe = !hasWorked && isHere && openEpisodeIn(change, sandbox) === undefined;
      return {
        decide: (current) => current,
        unsaved: { ...nothing, isDataMissing: !isSafe },
        unknown,
      };
    }
    const came = await alreadyHere(unit, change, look);
    const apply = await applied(change, cameOf(look, came), hasWorked);
    // Also without an agent, something wrote there after all was safe.
    const left = unsavedOf(look, came, seen !== undefined || look.isLast);
    const unsaved = { ...left, isDataMissing: left.isDataMissing || !isHere };
    const decide: Decide = (current) => apply(withCame(current, look, came));
    return {
      decide: seen ? (current) => withLossSeen(decide(current), sandbox, unsaved) : decide,
      unsaved,
      unknown: unknown ?? came.unknown,
    };
  }

  return { receive, study, closingsOf, madeIn, applied, remembered };
}
export type Receiving = ReturnType<typeof createReceiving>;
