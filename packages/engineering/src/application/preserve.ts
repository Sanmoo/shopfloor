import type { ChangeAroundActivity } from "@factory/execution/api/change-around-activity";
import type { SandboxPreservation } from "@factory/resources/api/sandbox-preservation";
import type { SandboxSituation } from "@factory/resources/api/sandbox-situation";
import type { Change, Loss, Outcome } from "../domain/change.ts";
import { entryOf, type StartedChange } from "../domain/delivery.ts";
import { emergencyFailed, type Fact, sandboxSilent } from "../domain/fact.ts";
import { type CheckoutState, keptBy } from "../domain/inspection.ts";
import {
  emergencyMessage,
  hasUncommitted,
  leftIn,
  outcomeOf,
  refusedWork,
  released,
  savedWork,
  withLeft,
  withLoss,
  workIn,
} from "../domain/preservation.ts";
import type { InTurn } from "./in-turn.ts";
import type { AnswerRecords, ChangeRepository, SandboxWorkspace } from "./ports.ts";
import type { Receiving } from "./receiving.ts";
import type { ThreeSteps } from "./three-steps.ts";

type Request = Parameters<ChangeAroundActivity["preserve"]>[0];
type Work = NonNullable<ReturnType<typeof workIn>>;
/** What the change is after the sandbox was looked at, from what it is then. */
type Decide = (change: StartedChange) => Change;

const noFolders = { total: 0, names: [] };

/** Saves what is only in a sandbox. Answers only what is already recorded, and only after the commits are here, each by its reference. */
export function createPreserve(deps: {
  readonly changes: Pick<ChangeRepository, "find" | "update">;
  readonly answers: Pick<AnswerRecords, "preservedIn">;
  readonly receiving: Receiving;
  readonly workspace: Pick<SandboxWorkspace, "read" | "commitRest">;
  readonly sandboxSituation: SandboxSituation;
  readonly sandboxPreservation: Pick<SandboxPreservation, "release">;
  readonly inTurn: InTurn;
  readonly threeSteps: ThreeSteps;
  readonly now: () => string;
  /** Of the module. */
  readonly stopping: AbortSignal;
}): (request: Request) => Promise<{ readonly kind: Outcome }> {
  const { changes, answers, receiving, workspace, threeSteps, stopping } = deps;

  function changeOf(unit: string): Change {
    const change = changes.find(unit);
    if (change === undefined) throw new Error(`the unit ${unit} does not exist`);
    return change;
  }

  /** `loss`: what is known to be gone. null: nothing. */
  function record(request: Request, decide: Decide, loss: Loss | null = null): Outcome {
    // What did not come because of the stop is not lost, nor is it safe.
    if (stopping.aborted) throw new Error("the module stopped before the answer");
    const { unit, sandbox } = request;
    // Nothing waits from here on: what is read is what is changed.
    const saved = decide(changeOf(unit) as StartedChange);
    const next = loss === null ? saved : withLoss(saved, loss);
    const outcome = loss?.isDataMissing ? "loss-recorded" : outcomeOf(next, loss !== null);
    const after = request.final ? withLeft(next, sandbox, outcome) : next;
    changes.update(unit, () => after, { request, outcome });
    return outcome;
  }

  /** It could not be saved. `seen`: the commits that are only there, when there is something. null: nobody saw what is there. */
  async function notSaved(
    request: Request,
    cause: Fact | null,
    seen: readonly string[] | null,
  ): Promise<Outcome> {
    const { sandbox, nothingRan } = request;
    const situation = await deps.sandboxSituation.verify({ resource: sandbox });
    if (situation.kind === "ceased") return vanished(request, seen);
    // Nobody worked there since all that was there was safe.
    if (seen === null && nothingRan) return record(request, (change) => change);
    const why = cause === null ? "its repository did not come from GitHub yet" : cause.text;
    throw new Error(`the work in the sandbox ${sandbox} was not saved: ${why}`);
  }

  function vanished(request: Request, seen: readonly string[] | null): Outcome {
    if (request.nothingRan && seen === null) return record(request, (change) => change);
    const { sandbox } = request;
    const known = { commits: seen ?? [], isDataMissing: true, hasStash: false, nested: noFolders };
    return record(request, (change) => change, { sandbox, at: deps.now(), ...known });
  }

  /** Reads here what came. */
  async function decided(
    request: Request,
    change: StartedChange,
    { given, occurrence }: Work,
    state: CheckoutState,
    tips: readonly string[],
    emergency: string | null,
  ): Promise<Decide> {
    if (tips.length === 0) return (current) => current;
    // Another one may begin in the meantime, in another sandbox.
    const occurrenceIn = (current: Change) => workIn(current, request.sandbox)!.occurrence;
    const made = await receiving.madeIn(change, given, tips);
    if (!occurrence.mayModify)
      return (current) => refusedWork(current, occurrenceIn(current), made, emergency);
    const received = await receiving.study(change, state);
    return (current) =>
      savedWork(current, occurrenceIn(current), received, made, !request.nothingRan);
  }

  /** The Factory commits what is in no commit. The next sandbox gets it from HEAD. `emergency`: null when there was nothing to commit. */
  async function commitRest(
    { sandbox }: Request,
    { given, occurrence }: Work,
    state: CheckoutState,
  ): Promise<
    | { readonly kind: "whole"; readonly state: CheckoutState; readonly emergency: string | null }
    | { readonly kind: "not-committed"; readonly cause: Fact }
  > {
    // Without a commit in HEAD, the files are still a change of what the agent got.
    const base = state.head ?? state.branch ?? given;
    const message = emergencyMessage(occurrence.position);
    const made = await threeSteps(() => workspace.commitRest({ sandbox, base, message }));
    if (made.kind !== "committed") {
      const cause = made.kind === "silent" ? sandboxSilent : emergencyFailed;
      return { kind: "not-committed", cause };
    }
    const emergency = made.commit === base ? null : made.commit;
    return { kind: "whole", state: { ...state, head: made.commit }, emergency };
  }

  async function bring(request: Request, change: StartedChange, work: Work): Promise<Outcome> {
    const { sandbox, final } = request;
    const where = { sandbox, branch: change.branch, accepted: entryOf(change) };
    const read = await threeSteps(() => workspace.read(where));
    if (read.kind !== "read") return await notSaved(request, sandboxSilent, null);
    const kept = keptBy(change);
    const onlyThere = (state: CheckoutState) => tipsOf(state).filter((tip) => !kept.includes(tip));
    const whole =
      final && hasUncommitted(read.state)
        ? await commitRest(request, work, read.state)
        : ({ kind: "whole", state: read.state, emergency: null } as const);
    if (whole.kind !== "whole") return await notSaved(request, whole.cause, onlyThere(read.state));

    const { state, emergency } = whole;
    const tips = tipsOf(state);
    const received = await receiving.receive(request, change, tips);
    if (received.kind !== "kept") return await notSaved(request, received.cause, onlyThere(state));
    const decide = await decided(request, change, work, state, tips, emergency);
    // Until it is final, what is in the folder is still there.
    return record(request, decide, final ? lossIn(sandbox, state, deps.now()) : null);
  }

  async function save(request: Request, change: Change): Promise<Outcome> {
    const { sandbox, nothingRan } = request;
    const work = workIn(change, sandbox);
    if (work === undefined) {
      if (!nothingRan) throw new Error(`the sandbox ${sandbox} has no code of the unit`);
      return record(request, (current) => current);
    }
    const situation = await deps.sandboxSituation.read({ resource: sandbox });
    if (situation.kind === "ceased") return vanished(request, null);
    return await bring(request, change as StartedChange, work);
  }

  /** Resources may end the sandbox from now on. After a fall in the middle, who asks again pays it. */
  async function letGo(unit: string, sandbox: string): Promise<void> {
    if (leftIn(changeOf(unit), sandbox)?.isReleased !== false) return;
    await deps.sandboxPreservation.release({ resource: sandbox });
    changes.update(unit, (current) => released(current, sandbox));
  }

  async function answerTo(request: Request): Promise<{ readonly kind: Outcome }> {
    const { unit, sandbox, final } = request;
    const change = changeOf(unit);
    // After the final one, nothing else runs there. Before it, an answer says nothing of the files.
    const known =
      leftIn(change, sandbox)?.outcome ?? (final ? undefined : answers.preservedIn(request));
    const kind = known ?? (await save(request, change));
    await letGo(unit, sandbox);
    return { kind };
  }

  return (request) => deps.inTurn(request.sandbox, () => answerTo(request));
}

/** What no commit has, and nobody saves. */
const lossIn = (sandbox: string, { hasStash, nested }: CheckoutState, at: string): Loss | null =>
  hasStash || nested.total > 0
    ? { sandbox, at, commits: [], isDataMissing: false, hasStash, nested }
    : null;

const tipsOf = ({ head, branch }: CheckoutState): readonly string[] =>
  [...new Set([head, branch])].filter((tip) => tip !== null);
