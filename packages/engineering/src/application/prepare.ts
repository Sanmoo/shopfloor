import type { Around, ChangeAroundActivity } from "@factory/execution/api/change-around-activity";
import type { SandboxSituation } from "@factory/resources/api/sandbox-situation";
import type { Change, Delivery } from "../domain/change.ts";
import {
  begun,
  commandIn,
  currentVersion,
  deliveryTo,
  entryOf,
  filling,
  prepared,
  type StartedChange,
} from "../domain/delivery.ts";
import {
  type Fact,
  installationFull,
  pathRefused,
  transferFailed,
  unitEnded,
  versionDamaged,
  workRefused,
} from "../domain/fact.ts";
import { isChanged, keptBy } from "../domain/inspection.ts";
import { leftIn } from "../domain/episode.ts";
import type { BringTarget } from "./bring-target.ts";
import type { InTurn } from "./in-turn.ts";
import type {
  AnswerRecords,
  ChangeRepository,
  InSandbox,
  LocalRepositories,
  Ready,
  RepositoryRecords,
  SandboxWorkspace,
} from "./ports.ts";
import type { ThreeSteps } from "./three-steps.ts";

type Answer = Awaited<ReturnType<ChangeAroundActivity["prepare"]>>;
type NotReady = Exclude<Answer, Ready>;

const inconclusive = { kind: "inconclusive" } as const;
const blocked = (fact: Fact) => ({ kind: "blocked", fact }) as const;

export function createPrepare(deps: {
  readonly changes: Pick<ChangeRepository, "find" | "update">;
  readonly answers: Pick<AnswerRecords, "readyIn" | "lastDeclaredIn">;
  readonly records: Pick<RepositoryRecords, "find">;
  readonly bringTarget: BringTarget;
  readonly repositories: Pick<LocalRepositories, "has" | "keep" | "check" | "bundle">;
  readonly workspace: SandboxWorkspace;
  readonly sandboxSituation: Pick<SandboxSituation, "verify">;
  readonly inTurn: InTurn;
  readonly threeSteps: ThreeSteps;
  readonly newId: () => string;
  /** Of the module. */
  readonly stopping: AbortSignal;
}): ChangeAroundActivity["prepare"] {
  const { changes, answers, records, repositories, workspace, threeSteps, stopping } = deps;

  /** With the commit where it starts, which is only recorded when its code leaves for a sandbox. */
  function startedChange(request: Around): StartedChange {
    const { unit, position } = request;
    const change = changes.find(unit);
    if (change === undefined) throw new Error(`the unit ${unit} does not exist`);
    const startCommit = change.startCommit ?? answers.lastDeclaredIn(request);
    if (startCommit === undefined)
      throw new Error(`the unit ${unit} got no Declaration in the position ${position}`);
    return begun({ ...change, startCommit }, request);
  }

  async function fill(
    unit: string,
    sandbox: string,
    { startCommit, branch, base, loose }: StartedChange,
    code: { readonly commit: string; readonly bundle: string },
  ): Promise<InSandbox> {
    const left = commandIn(changes.find(unit)!, sandbox);
    if (left !== null) {
      // Later, it would delete what the agent did.
      const ended = await workspace.end({ sandbox, command: left });
      if (ended.kind !== "done") return ended;
    }
    const command = deps.newId();
    changes.update(unit, (current) => filling(current, startCommit, { sandbox, command }));
    return await workspace.fill({
      ...code,
      sandbox,
      command,
      unit,
      branch,
      base,
      startCommit,
      loose,
    });
  }

  async function putCode(
    { unit, sandbox }: Around,
    change: StartedChange,
    commit: string,
  ): Promise<InSandbox | NotReady> {
    const { startCommit, loose } = change;
    const { number } = change.identity!;
    if (!repositories.has(number)) {
      // Its folder is gone. What came from GitHub comes again.
      const brought = await deps.bringTarget(unit);
      if (brought.kind !== "kept") return brought;
    }
    // It may have gone and come back for another unit. If the commit did not come back, the check says it.
    await repositories.keep({ number, unit, commit: startCommit });
    const checked = await repositories.check({ number, unit, commit, startCommit });
    if (checked.kind === "failed") return inconclusive;
    if (checked.kind === "damaged") return blocked(versionDamaged);

    const others = [startCommit, ...loose];
    const lent = await repositories.bundle(
      { number, unit, commit, others, signal: stopping },
      (bundle) => threeSteps(() => fill(unit, sandbox, change, { commit, bundle })),
    );
    switch (lent.kind) {
      case "used":
        return lent.answer;
      case "damaged":
        return blocked(versionDamaged);
      case "full":
        return blocked(installationFull);
      case "path-refused":
        return blocked(pathRefused(commit));
      case "failed":
        return inconclusive;
    }
  }

  /** The code that is in the sandbox stays. The one that another occurrence left may not be the one that this one would be told. */
  async function checkCode(
    sandbox: string,
    change: StartedChange,
    { commit, isOfAnother }: ReturnType<typeof deliveryTo>,
  ): Promise<InSandbox> {
    const checked = await threeSteps(() => workspace.check({ sandbox }));
    if (checked.kind !== "done" || !isOfAnother) return checked;
    const { branch } = change;
    const where = { sandbox, branch, known: keptBy(change), accepted: entryOf(change) };
    const read = await threeSteps(() => workspace.read(where));
    if (read.kind !== "read") return read;
    return { kind: isChanged(read.state, commit) ? "refused" : "done" };
  }

  /** Who refuses may have ended, and who is silent may be alive. */
  async function reasonOf(kind: "silent" | "refused", resource: string): Promise<NotReady> {
    const situation = await deps.sandboxSituation.verify({ resource });
    if (situation.kind === "ceased") return inconclusive;
    return kind === "silent"
      ? blocked(transferFailed)
      : { kind: "sandbox-unusable", fact: workRefused };
  }

  function record(request: Around, start: string, delivery: Delivery): Ready {
    const { commit, recovery } = delivery;
    const change = changes.find(request.unit)!;
    const ready: Ready = {
      kind: "ready",
      checkouts: [
        {
          repository: records.find(change.identity!.number)!.name,
          path: workspace.checkout,
          commit,
        },
      ],
      change: {
        startCommit: start,
        base: change.base,
        currentCommit: currentVersion(change),
        hasPullRequest: false,
      },
      recovery,
    };
    const decide = (current: Change) =>
      prepared({ ...current, startCommit: start }, request, delivery);
    changes.update(request.unit, decide, { request, ready });
    return ready;
  }

  async function answerTo(request: Around): Promise<Answer> {
    const { unit, sandbox } = request;
    const known = answers.readyIn(request);
    if (known !== undefined) return known;
    if (hasEnded(unit)) return blocked(unitEnded);
    const change = startedChange(request);
    const delivery = deliveryTo(change, request);
    const put = delivery.isThere
      ? await checkCode(sandbox, change, delivery)
      : await putCode(request, change, delivery.commit);
    // The records may be closed from now on. Nobody works in the sandbox yet, and the next start does it again.
    if (stopping.aborted) return inconclusive;
    if (put.kind === "silent" || put.kind === "refused") return await reasonOf(put.kind, sandbox);
    if (put.kind !== "done") return put;
    // It may have ended meanwhile.
    return hasEnded(unit) ? blocked(unitEnded) : record(request, change.startCommit, delivery);
  }

  const hasEnded = (unit: string) => (changes.find(unit)?.endedAt ?? null) !== null;

  /** The team gave up what is there, or it ended: what an agent did in it from now on, nobody would save. */
  function isLeft({ unit, sandbox }: Around): boolean {
    const change = changes.find(unit);
    return change !== undefined && leftIn(change, sandbox) !== undefined;
  }

  return (request) =>
    deps.inTurn(request.sandbox, () =>
      isLeft(request) ? reasonOf("refused", request.sandbox) : answerTo(request),
    );
}
