import type { Around, ChangeAroundActivity } from "@factory/execution/api/change-around-activity";
import type { SandboxSituation } from "@factory/resources/api/sandbox-situation";
import type { Change } from "../domain/change.ts";
import { entryOf, type StartedChange } from "../domain/delivery.ts";
import { deliveryDamaged, type Fact, sandboxSilent } from "../domain/fact.ts";
import {
  changedByReader,
  type CheckoutState,
  givenTo,
  isChanged,
  judged,
  type Judgement,
  reasonsIn,
} from "../domain/inspection.ts";
import { leftIn } from "../domain/preservation.ts";
import type { InTurn } from "./in-turn.ts";
import type { AnswerRecords, ChangeRepository, SandboxWorkspace } from "./ports.ts";
import { notReceived, type Receiving } from "./receiving.ts";
import type { ThreeSteps } from "./three-steps.ts";

type Request = Around & { readonly delivery: number };
type Answer = Awaited<ReturnType<ChangeAroundActivity["inspect"]>>;
/** Nothing is recorded but the answer. */
const correctable = (change: Change, reasons: readonly Fact[]) =>
  ({ change, judgement: { kind: "correctable", reasons } }) as const;
export function createInspect(deps: {
  readonly changes: Pick<ChangeRepository, "find" | "update">;
  readonly answers: Pick<AnswerRecords, "inspectedIn">;
  readonly receiving: Receiving;
  readonly workspace: Pick<SandboxWorkspace, "read">;
  readonly sandboxSituation: SandboxSituation;
  readonly inTurn: InTurn;
  readonly threeSteps: ThreeSteps;
  readonly now: () => string;
  /** Of the module. */
  readonly stopping: AbortSignal;
}): ChangeAroundActivity["inspect"] {
  const { changes, answers, receiving, workspace, threeSteps, stopping } = deps;

  function preparedChange({ unit, position }: Request): StartedChange {
    const change = changes.find(unit);
    if (!change?.startCommit)
      throw new Error(`the unit ${unit} has no code in the position ${position}`);
    return { ...change, startCommit: change.startCommit };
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

  /** An activity that could only read, and is not where it began. If its commits come, the next agent knows that they were refused. */
  async function refuse(
    request: Request,
    change: StartedChange,
    state: CheckoutState,
    given: string,
    others: readonly string[],
  ): Promise<Answer> {
    const received = await receiving.receive(request, change, others);
    const isKept = received.kind === "kept";
    const onlyHeadMoved = !isChanged({ ...state, head: given }, given);
    // Nothing says yet whether it made the commit, or only looks at it.
    if (!isKept && onlyHeadMoved) return await notChecked(request, received.cause);
    const made = isKept ? await receiving.madeIn(change, given, others) : [];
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
      tips.length > 0
        ? await receiving.receive(request, change, tips)
        : notReceived(deliveryDamaged);
    if (received.kind === "kept") {
      const commits = await receiving.study(change, state);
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
    // It may be ending, and what it said last is kept.
    if (leftIn(change, sandbox) !== undefined) return { kind: "not-inspectable" };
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
