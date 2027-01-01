import type { ChangeAroundActivity } from "@factory/execution/api/change-around-activity";
import type { SandboxSituation } from "@factory/resources/api/sandbox-situation";
import type { Change, Look, Outcome, Unsaved } from "../domain/change.ts";
import { entryOf, type StartedChange } from "../domain/delivery.ts";
import {
  cameOf,
  isNothing,
  leftIn,
  lookAt,
  nothing,
  type Risk,
  settled,
  tipsOf,
  unsavedOf,
  withCommits,
  withoutLook,
} from "../domain/episode.ts";
import { emergencyFailed, sandboxSilent } from "../domain/fact.ts";
import { keptBy } from "../domain/inspection.ts";
import {
  emergencyMessage,
  isLost,
  outcomeOf,
  takenWith,
  withLeft,
  withLoss,
  withLossSeen,
  withoutLoss,
  workIn,
} from "../domain/preservation.ts";
import type { Debts } from "./debts.ts";
import type { Episodes } from "./episodes.ts";
import type { InTurn } from "./in-turn.ts";
import type { AnswerRecords, ChangeRepository, SandboxWorkspace } from "./ports.ts";
import { type Decide, notReceived, type NotReceived, type Receiving } from "./receiving.ts";
import type { ThreeSteps } from "./three-steps.ts";

type Asked = Parameters<ChangeAroundActivity["preserve"]>[0];
/** `asked`: who gets the same answer if it asks again. null: the team, which sees what becomes of the episode. */
type Request = Pick<Asked, "unit" | "sandbox" | "final" | "nothingRan"> & {
  readonly asked: Asked | null;
};
/** Kept with what it says. */
const answeredWith = (asked: Asked | null, outcome: Outcome) =>
  asked ? { request: asked, outcome } : undefined;
type Work = NonNullable<ReturnType<typeof workIn>>;
/** `failure`: why not all of it came. */
type Brought = { readonly look: Look; readonly failure: NotReceived | null };
type Answer = { readonly kind: Outcome } | { readonly kind: "not-preserved"; readonly risk: Risk };

/** Saves what is only in a sandbox. Answers only what is already recorded, and only after the commits are here, each by its reference. */
export function createPreserve(deps: {
  readonly changes: Pick<ChangeRepository, "find" | "update">;
  readonly answers: Pick<AnswerRecords, "preservedIn">;
  readonly receiving: Receiving;
  readonly episodes: Episodes;
  readonly debts: Pick<Debts, "pay">;
  readonly workspace: Pick<SandboxWorkspace, "read" | "commitRest">;
  readonly sandboxSituation: SandboxSituation;
  readonly inTurn: InTurn;
  readonly threeSteps: ThreeSteps;
  readonly now: () => string;
}) {
  const { changes, answers, receiving, episodes, workspace, threeSteps } = deps;

  function changeOf(unit: string): Change {
    const change = changes.find(unit);
    if (change === undefined) throw new Error(`the unit ${unit} does not exist`);
    return change;
  }

  /** A loss is for good. Of one that the team already gave up, the next start still looks for the commit. */
  function recordGone(
    request: Request,
    { decide, unknown }: Awaited<ReturnType<Receiving["remembered"]>>,
    lost: Unsaved,
  ): Answer {
    if (unknown !== null && !leftIn(changeOf(request.unit), request.sandbox)?.isFinal)
      throw new Error(`nobody knows whether the commit ${unknown} is here`);
    return record(request, decide, lost, true);
  }

  /** `isGone`: nobody saves any more what is `unsaved`. Until then, it is still there. */
  function record(
    request: Request,
    decide: Decide,
    unsaved: Unsaved,
    isGone = request.final,
  ): Answer {
    episodes.mayRecord();
    const { unit, sandbox, final, asked } = request;
    // Nothing waits from here on: what is read is what is changed.
    const change = changeOf(unit) as StartedChange;
    const left = leftIn(change, sandbox);
    if (left?.isFinal) {
      // The team gave it up meanwhile. What came all the same is not lost.
      changes.update(unit, () => decide(change));
      return { kind: left.outcome };
    }
    // This one knows better than who only knew that the sandbox ended.
    const saved = settled(decide(left ? withoutLoss(change, sandbox) : change), sandbox);
    const lost = isGone || left ? unsaved : nothing;
    const loss = { sandbox, at: deps.now(), isDiscarded: false, ...lost };
    const next = isNothing(lost) ? saved : withLoss(saved, loss);
    const outcome = outcomeOf(next, lost);
    const after =
      final || left
        ? withoutLook(withLeft(next, { sandbox, outcome, isFinal: true }), sandbox)
        : next;
    changes.update(unit, () => after, answeredWith(asked, outcome));
    return { kind: outcome };
  }

  async function receive(request: Request, change: StartedChange, look: Look) {
    const received = await receiving.receive(request, change, tipsOf(look));
    return received.kind === "kept" ? null : received;
  }

  /** With a commit of the Factory of what is in no commit. */
  async function bringAll(
    request: Request,
    change: StartedChange,
    { given, occurrence }: Work,
    look: Look,
  ): Promise<Brought> {
    const { unit, sandbox } = request;
    // Without a commit in HEAD, the files are still a change of what the agent got.
    const base = look.head ?? look.branch ?? given;
    const message = emergencyMessage(occurrence.position);
    const made = await threeSteps(() => workspace.commitRest({ sandbox, base, message }));
    if (made.kind === "silent") return { look, failure: notReceived(sandboxSilent) };
    if (made.kind !== "committed")
      return { look, failure: notReceived(emergencyFailed(made.names)) };
    const whole =
      made.commit === base ? { ...look, hasFiles: false } : { ...look, emergency: made.commit };
    episodes.note(unit, whole);
    return { look: whole, failure: await receive(request, change, whole) };
  }

  /** undefined: it did not say what it has. */
  async function bring(
    request: Request,
    change: StartedChange,
    work: Work,
  ): Promise<Brought | undefined> {
    const { unit, sandbox, final } = request;
    const { branch } = change;
    const where = { sandbox, branch, known: keptBy(change), accepted: entryOf(change) };
    const read = await threeSteps(() => workspace.read(where));
    if (read.kind !== "read") return undefined;
    const look = lookAt(sandbox, read.state, final);
    episodes.note(unit, look);
    const hasFiles = final && look.hasFiles;
    const brought = hasFiles
      ? await bringAll(request, change, work, look)
      : { look, failure: await receive(request, change, look) };
    const cause = brought.failure?.cause ?? sandboxSilent;
    const tips = tipsOf(look);
    // What never comes, as a file or a commit that Git refuses, does not hold the rest of what the agent committed.
    if (cause !== sandboxSilent && (hasFiles || tips.length > 1))
      for (const tip of tips) await receiving.receive(request, change, [tip]);
    return brought;
  }

  /** `brought`: undefined when the sandbox did not say what it has. */
  const remembered = ({ unit, sandbox, nothingRan }: Request, brought?: Brought) =>
    receiving.remembered({ unit, sandbox }, changeOf(unit) as StartedChange, {
      seen: brought?.look,
      hasWorked: !nothingRan,
    });

  async function withoutSandbox(request: Request): Promise<Answer> {
    const known = await remembered(request);
    return recordGone(request, known, takenWith(known.unsaved, !request.nothingRan));
  }

  /** Not all of it came now. What is recorded, or came before a fall, may be all that there was. */
  async function withoutAll(request: Request, brought: Brought | undefined): Promise<Answer> {
    const { unit, sandbox } = request;
    const known = await remembered(request, brought);
    const { decide, unsaved } = known;
    if (!isLost(unsaved)) return record(request, decide, unsaved);
    // Last of all: it may have ended in the meantime.
    const situation = await deps.sandboxSituation.verify({ resource: sandbox });
    if (situation.kind === "ceased" || leftIn(changeOf(unit), sandbox))
      return recordGone(request, known, unsaved);
    const cause = brought?.failure ? brought.failure.cause : sandboxSilent;
    const risk = await episodes.open(unit, sandbox, { cause, unsaved, decide, isActive: false });
    return { kind: "not-preserved", risk };
  }

  async function save(request: Request, change: Change): Promise<Answer> {
    const { sandbox, nothingRan } = request;
    const work = workIn(change, sandbox);
    if (work === undefined) {
      if (!nothingRan) throw new Error(`the sandbox ${sandbox} has no code of the unit`);
      return record(request, (current) => current, nothing);
    }
    const situation = await deps.sandboxSituation.read({ resource: sandbox });
    if (situation.kind === "ceased") return await withoutSandbox(request);
    const brought = await bring(request, change as StartedChange, work);
    if (brought?.failure !== null) return await withoutAll(request, brought);

    const { look } = brought;
    const all = { tips: tipsOf(look), commits: [] };
    const came = cameOf(look, all);
    const decide = await receiving.applied(change as StartedChange, came, !nothingRan);
    const unsaved = unsavedOf(look, all, true);
    return record(
      request,
      (current) => withLossSeen(withCommits(decide(current), look), sandbox, unsaved),
      unsaved,
    );
  }

  async function answerTo(request: Request): Promise<Answer> {
    const { unit, sandbox, final, asked } = request;
    const change = changeOf(unit);
    const left = leftIn(change, sandbox);
    // After the final one, nothing else runs there. Before it, an answer says nothing of the files.
    const given = asked && !final ? answers.preservedIn(asked) : undefined;
    const known = left?.isFinal ? left.outcome : given;
    if (known === undefined) episodes.stopped(unit, sandbox);
    const answer = known === undefined ? await save(request, change) : { kind: known };
    // After a fall in the middle, who asks again pays it.
    await deps.debts.pay(unit, sandbox);
    return answer;
  }

  const inTurn = (request: Request) => deps.inTurn(request.sandbox, () => answerTo(request));
  return {
    preserve: (asked: Asked): Promise<Answer> => {
      const { unit, sandbox, final, nothingRan } = asked;
      return inTurn({ unit, sandbox, final, nothingRan, asked });
    },
    /** The run is over, and nobody else asks. */
    again: (unit: string, sandbox: string): Promise<Answer> =>
      inTurn({ unit, sandbox, final: true, nothingRan: false, asked: null }),
  };
}
