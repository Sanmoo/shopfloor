import type { StartedChange } from "../domain/delivery.ts";
import {
  deliveryDamaged,
  deliveryTooLarge,
  type Fact,
  installationFull,
  sandboxSilent,
} from "../domain/fact.ts";
import { type CheckoutState, keptBy, type Received } from "../domain/inspection.ts";
import type { BringTarget } from "./bring-target.ts";
import type { LocalRepositories, SandboxWorkspace } from "./ports.ts";
import type { ThreeSteps } from "./three-steps.ts";

/** Why the commits did not come. null: the repository of the unit did not come from GitHub yet, and nothing says that it will not. */
export type NotReceived = { readonly kind: "not-received"; readonly cause: Fact | null };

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
    "has" | "keepWhole" | "receive" | "commitsIn" | "faultsIn"
  >;
  readonly workspace: Pick<SandboxWorkspace, "take">;
  readonly threeSteps: ThreeSteps;
  /** Of the module. */
  readonly stopping: AbortSignal;
}) {
  const { repositories, workspace, threeSteps, stopping } = deps;

  /** The Installation has these commits, by a reference of each one, when the answer is `kept`. */
  async function receive(
    { unit, sandbox }: { readonly unit: string; readonly sandbox: string },
    change: StartedChange,
    commits: readonly string[],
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
        workspace.take({ sandbox, commits: missing, known, into }),
      );
    });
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
  async function tipsOf(number: number, { head, branch }: CheckoutState) {
    if (head === null || branch === null || head === branch)
      return { commit: (branch ?? head)!, other: null };
    const ofBranch = await commitsIn(number, branch, head);
    if (ofBranch.commits.length === 0) return { commit: head, other: null };
    const ofHead = await commitsIn(number, head, branch);
    return { commit: branch, other: ofHead.commits.length > 0 ? head : null };
  }

  /** What came. Reads only the Installation. */
  async function study(
    { identity, startCommit }: StartedChange,
    state: CheckoutState,
  ): Promise<Received> {
    const { number } = identity!;
    const { commit, other } = await tipsOf(number, state);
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

  return { receive, study, madeIn };
}
export type Receiving = ReturnType<typeof createReceiving>;
