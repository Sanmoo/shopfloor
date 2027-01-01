import type { Around, ChangeAroundActivity } from "@factory/execution/api/change-around-activity";
import type { SandboxSituation } from "@factory/resources/api/sandbox-situation";
import type { Change, Look } from "../domain/change.ts";
import { entryOf, type StartedChange, withAcceptance } from "../domain/delivery.ts";
import {
  leftIn,
  lookAt,
  tipsOf,
  triedAgain,
  unsavedOf,
  withCommits,
  withEpisode,
} from "../domain/episode.ts";
import { type Fact, sandboxSilent } from "../domain/fact.ts";
import {
  changedByReader,
  type CheckoutState,
  givenTo,
  isChanged,
  judged,
  type Judgement,
  keptBy,
  reasonsIn,
  reasonsInMessages,
} from "../domain/inspection.ts";
import { withLossSeen } from "../domain/preservation.ts";
import type { Debts } from "./debts.ts";
import type { Episodes } from "./episodes.ts";
import type { InTurn } from "./in-turn.ts";
import type { AnswerRecords, ChangeRepository, SandboxWorkspace } from "./ports.ts";
import type { Receiving } from "./receiving.ts";
import type { ThreeSteps } from "./three-steps.ts";

type Received = Awaited<ReturnType<Receiving["receive"]>>;
type Request = Around & { readonly delivery: number };
type Answer = Awaited<ReturnType<ChangeAroundActivity["inspect"]>>;
/** Nothing is recorded but the answer. */
const correctable = (change: Change, reasons: readonly Fact[]) =>
  ({ change, judgement: { kind: "correctable", reasons } }) as const;
export function createInspect(deps: {
  readonly changes: Pick<ChangeRepository, "find" | "update">;
  readonly answers: Pick<AnswerRecords, "inspectedIn">;
  readonly receiving: Receiving;
  readonly episodes: Episodes;
  readonly debts: Pick<Debts, "pay">;
  readonly workspace: Pick<SandboxWorkspace, "read">;
  readonly sandboxSituation: SandboxSituation;
  readonly inTurn: InTurn;
  readonly threeSteps: ThreeSteps;
  readonly now: () => string;
}): ChangeAroundActivity["inspect"] {
  const { changes, answers, receiving, episodes, workspace, threeSteps } = deps;

  function preparedChange({ unit, position }: Request): StartedChange {
    const change = changes.find(unit);
    if (!change?.startCommit)
      throw new Error(`the unit ${unit} has no code in the position ${position}`);
    return { ...change, startCommit: change.startCommit };
  }

  /** The answer, kept with what it changes. `received`: null when there was no commit to bring. */
  async function record(
    request: Request,
    look: Look,
    received: Received | null,
    decide: (change: StartedChange) => { readonly change: Change; readonly judgement: Judgement },
  ): Promise<Answer> {
    episodes.mayRecord();
    const { unit, sandbox } = request;
    // Nothing waits from here on: what is read is what is changed.
    const { change, judgement } = decide(preparedChange(request));
    const isActive = judgement.kind === "correctable";
    const goesOn = isActive ? { isActive, isDataMissing: true } : { isActive };
    const after = () => {
      if (received === null) return withEpisode(change, sandbox, goesOn);
      if (received.kind === "kept") {
        const unsaved = unsavedOf(look, { tips: tipsOf(look), commits: [] }, true);
        return withLossSeen(withCommits(change, look), sandbox, unsaved);
      }
      const { cause } = received;
      const unsaved = unsavedOf(look, { tips: [], commits: [] }, true);
      return cause === null
        ? withEpisode(change, sandbox, goesOn)
        : triedAgain(change, sandbox, { at: deps.now(), cause, unsaved, isActive });
    };
    // The team gave it up meanwhile, or it ended: the agent does not go back there.
    if (isActive && leftIn(change, sandbox) !== undefined) {
      changes.update(unit, after);
      return { kind: "not-inspectable" };
    }
    const isAccepted = judgement.kind === "acceptable";
    changes.update(unit, () => withAcceptance(after(), sandbox, isAccepted), {
      request,
      inspected: judgement,
    });
    await deps.debts.pay(unit, sandbox);
    return judgement;
  }

  /** It could not be checked: who asks again has it checked again. `look`: undefined when it did not say what it has. */
  async function notChecked(request: Request, cause: Fact | null, look?: Look): Promise<Answer> {
    const { unit, sandbox } = request;
    const change = preparedChange(request);
    const known = await receiving.remembered(request, change, { seen: look, hasWorked: true });
    // Last of all: it may have ended in the meantime.
    const situation = await deps.sandboxSituation.verify({ resource: sandbox });
    // The team may have given it up, and then nobody asks about it again.
    if (leftIn(changes.find(unit)!, sandbox) !== undefined) {
      changes.update(unit, (current) => known.decide(current as StartedChange));
      return { kind: "not-inspectable" };
    }
    if (situation.kind === "ceased") return { kind: "not-inspectable" };
    const risk = await episodes.open(unit, sandbox, { cause, ...known, isActive: false });
    return { kind: "not-preserved", risk };
  }

  /** An activity that could only read, and is not where it began. If its commits come, the next agent knows that they were refused. */
  async function refuse(
    request: Request,
    change: StartedChange,
    state: CheckoutState,
    look: Look,
    given: string,
  ): Promise<Answer> {
    const others = tipsOf(look).filter((tip) => tip !== given);
    const received = await receiving.receive(request, change, others);
    const isKept = received.kind === "kept";
    const onlyHeadMoved = !isChanged({ ...state, head: given }, given);
    // Nothing says yet whether it made the commit, or only looks at it.
    if (!isKept && onlyHeadMoved) return await notChecked(request, received.cause, look);
    const made = isKept ? await receiving.madeIn(change, given, others) : [];
    if (!onlyHeadMoved || made.length > 0)
      return await record(request, look, received, (current) =>
        changedByReader(current, request, made),
      );
    const reasons = reasonsIn(state, change.branch, false);
    return await record(request, look, received, (current) => correctable(current, reasons));
  }

  async function judge(
    request: Request,
    change: StartedChange,
    state: CheckoutState,
    look: Look,
  ): Promise<Answer> {
    const reasons = reasonsIn(state, change.branch, request.mayModify);
    // Without any commit there is always a reason: HEAD is not on the branch.
    const tips = tipsOf(look);
    const received = tips.length > 0 ? await receiving.receive(request, change, tips) : null;
    if (received?.kind === "kept") {
      const commits = await receiving.study(change, state);
      const { commit } = commits;
      // Who may only read cannot write a message again.
      const closings = request.mayModify ? await receiving.closingsOf(change, commit) : [];
      const all = [...reasons, ...reasonsInMessages(closings, commit)];
      return await record(request, look, received, (current) =>
        judged(current, request, commits, all, deps.now()),
      );
    }
    if (received !== null && reasons.length === 0)
      return await notChecked(request, received.cause, look);
    return await record(request, look, received, (current) => correctable(current, reasons));
  }

  async function answerTo(request: Request): Promise<Answer> {
    const { sandbox, mayModify } = request;
    const known = answers.inspectedIn(request);
    if (known !== undefined) return known;
    const change = preparedChange(request);
    const given = givenTo(change, request);
    // It may be ending, and what it said last is kept.
    if (leftIn(change, sandbox) !== undefined) return { kind: "not-inspectable" };
    const situation = await deps.sandboxSituation.read({ resource: sandbox });
    if (situation.kind === "ceased") return { kind: "not-inspectable" };

    episodes.stopped(request.unit, sandbox);
    const { branch } = change;
    const where = { sandbox, branch, known: keptBy(change), accepted: entryOf(change) };
    const read = await threeSteps(() => workspace.read(where));
    if (read.kind !== "read") return await notChecked(request, sandboxSilent);
    const { state } = read;
    const look = lookAt(sandbox, state, false);
    episodes.note(request.unit, look);
    if (mayModify || !isChanged(state, given)) return await judge(request, change, state, look);
    return await refuse(request, change, state, look, given);
  }

  return (request) => deps.inTurn(request.sandbox, () => answerTo(request));
}
