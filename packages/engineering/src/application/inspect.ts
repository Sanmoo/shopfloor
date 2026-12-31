import type { Around, ChangeAroundActivity } from "@factory/execution/api/change-around-activity";
import type { SandboxSituation } from "@factory/resources/api/sandbox-situation";
import type { Change } from "../domain/change.ts";
import { entryOf, type StartedChange } from "../domain/delivery.ts";
import {
  deliveryDamaged,
  deliveryTooLarge,
  type Fact,
  installationFull,
  sandboxSilent,
} from "../domain/fact.ts";
import {
  changedByReader,
  type CheckoutState,
  givenTo,
  isChanged,
  judged,
  type Judgement,
  keptBy,
  reasonsIn,
  type Received,
} from "../domain/inspection.ts";
import type { BringTarget } from "./bring-target.ts";
import type { InTurn } from "./in-turn.ts";
import type {
  AnswerRecords,
  ChangeRepository,
  LocalRepositories,
  SandboxWorkspace,
} from "./ports.ts";
import type { ThreeSteps } from "./three-steps.ts";

type Request = Around & { readonly delivery: number };
type Answer = Awaited<ReturnType<ChangeAroundActivity["inspect"]>>;
/** Why the commits did not come. null: the repository of the unit did not come from GitHub yet, and nothing says that it will not. */
type NotReceived = { readonly kind: "not-received"; readonly cause: Fact | null };

const notReceived = (cause: Fact | null): NotReceived => ({ kind: "not-received", cause });
/** Nothing is recorded but the answer. */
const correctable = (change: Change, reasons: readonly Fact[]) =>
  ({ change, judgement: { kind: "correctable", reasons } }) as const;
const causes: Readonly<Record<string, Fact>> = {
  silent: sandboxSilent,
  refused: sandboxSilent,
  full: installationFull,
  "too-large": deliveryTooLarge,
};

export function createInspect(deps: {
  readonly changes: Pick<ChangeRepository, "find" | "update">;
  readonly answers: Pick<AnswerRecords, "inspectedIn">;
  readonly bringTarget: BringTarget;
  readonly repositories: Pick<
    LocalRepositories,
    "has" | "keepWhole" | "receive" | "commitsIn" | "faultsIn"
  >;
  readonly workspace: Pick<SandboxWorkspace, "read" | "take">;
  readonly sandboxSituation: SandboxSituation;
  readonly inTurn: InTurn;
  readonly threeSteps: ThreeSteps;
  readonly now: () => string;
  /** Of the module. */
  readonly stopping: AbortSignal;
}): ChangeAroundActivity["inspect"] {
  const { changes, answers, repositories, workspace, threeSteps, stopping } = deps;

  function preparedChange({ unit, position }: Request): StartedChange {
    const change = changes.find(unit);
    if (!change?.startCommit)
      throw new Error(`the unit ${unit} has no code in the position ${position}`);
    return { ...change, startCommit: change.startCommit };
  }

  /** The Installation has these commits, by a reference of each one, when the answer is `kept`. */
  async function receive(
    { unit, sandbox }: Request,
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

  /** Reads only the Installation. */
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

  /** The answer, kept with what it changes. */
  function record(
    request: Request,
    decide: (change: StartedChange) => { readonly change: Change; readonly judgement: Judgement },
  ): Judgement {
    // What did not come because of the stop is not a reason for anything.
    if (stopping.aborted) throw new Error("the module stopped before the answer");
    // Nothing waits from here on: what is read is what is changed.
    const { change, judgement } = decide(preparedChange(request));
    changes.update(request.unit, () => change, { request, inspected: judgement });
    return judgement;
  }

  /** It could not be checked. Nothing is recorded, and who asks again has it checked again. */
  async function notChecked(
    { sandbox }: Request,
    cause: Fact | null,
  ): Promise<{ readonly kind: "not-inspectable" }> {
    const situation = await deps.sandboxSituation.verify({ resource: sandbox });
    if (situation.kind === "ceased") return { kind: "not-inspectable" };
    const why = cause === null ? "its repository did not come from GitHub yet" : cause.text;
    throw new Error(`the delivery in the sandbox ${sandbox} was not checked: ${why}`);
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

  /** An activity that could only read, and is not where it began. If its commits come, the next agent knows that they were refused. */
  async function refuse(
    request: Request,
    change: StartedChange,
    state: CheckoutState,
    given: string,
    others: readonly string[],
  ): Promise<Answer> {
    const received = await receive(request, change, others);
    const isKept = received.kind === "kept";
    const onlyHeadMoved = !isChanged({ ...state, head: given }, given);
    // Nothing says yet whether it made the commit, or only looks at it.
    if (!isKept && onlyHeadMoved) return await notChecked(request, received.cause);
    const made = isKept ? await madeIn(change, given, others) : [];
    if (!onlyHeadMoved || made.length > 0)
      return record(request, (current) => changedByReader(current, request, made));
    const reasons = reasonsIn(state, change.branch, false);
    return record(request, (current) => correctable(current, reasons));
  }

  async function judge(
    request: Request,
    change: StartedChange,
    state: CheckoutState,
    tips: readonly string[],
  ): Promise<Answer> {
    const reasons = reasonsIn(state, change.branch, request.mayModify);
    // Without any commit there is always a reason: HEAD is not on the branch.
    const received =
      tips.length > 0 ? await receive(request, change, tips) : notReceived(deliveryDamaged);
    if (received.kind === "kept") {
      const commits = await study(change, state);
      return record(request, (current) => judged(current, request, commits, reasons, deps.now()));
    }
    if (reasons.length === 0) return await notChecked(request, received.cause);
    return record(request, (current) => correctable(current, reasons));
  }

  async function answerTo(request: Request): Promise<Answer> {
    const { sandbox, mayModify } = request;
    const known = answers.inspectedIn(request);
    if (known !== undefined) return known;
    const change = preparedChange(request);
    const given = givenTo(change, request);
    const situation = await deps.sandboxSituation.read({ resource: sandbox });
    if (situation.kind === "ceased") return { kind: "not-inspectable" };

    const where = { sandbox, branch: change.branch, accepted: entryOf(change) };
    const read = await threeSteps(() => workspace.read(where));
    if (read.kind !== "read") return await notChecked(request, sandboxSilent);
    const { state } = read;
    const tips = [...new Set([state.head, state.branch])].filter((tip) => tip !== null);
    if (mayModify || !isChanged(state, given)) return await judge(request, change, state, tips);
    const others = tips.filter((tip) => tip !== given);
    return await refuse(request, change, state, given, others);
  }

  return (request) => deps.inTurn(request.sandbox, () => answerTo(request));
}
