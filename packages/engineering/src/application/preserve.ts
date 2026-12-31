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
} from "../domain/episode.ts";
import { emergencyFailed, sandboxSilent } from "../domain/fact.ts";
import { keptBy } from "../domain/inspection.ts";
import {
  emergencyMessage,
  isLost,
  outcomeOf,
  withLeft,
  withLoss,
  workIn,
} from "../domain/preservation.ts";
import type { Debts } from "./debts.ts";
import type { Episodes } from "./episodes.ts";
import type { InTurn } from "./in-turn.ts";
import type { AnswerRecords, ChangeRepository, SandboxWorkspace } from "./ports.ts";
import { type Decide, notReceived, type NotReceived, type Receiving } from "./receiving.ts";
import type { ThreeSteps } from "./three-steps.ts";

type Request = Parameters<ChangeAroundActivity["preserve"]>[0];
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
}): (request: Request) => Promise<Answer> {
  const { changes, answers, receiving, episodes, workspace, threeSteps } = deps;

  function changeOf(unit: string): Change {
    const change = changes.find(unit);
    if (change === undefined) throw new Error(`the unit ${unit} does not exist`);
    return change;
  }

  /** A loss is for good. */
  function recordGone(
    request: Request,
    { decide, unknown }: Awaited<ReturnType<Receiving["remembered"]>>,
    lost: Unsaved,
  ): Answer {
    if (unknown !== null) throw new Error(`nobody knows whether the commit ${unknown} is here`);
    return record(request, decide, lost);
  }

  /** `lost`: what nobody saves any more. */
  function record(request: Request, decide: Decide, lost: Unsaved): Answer {
    episodes.mayRecord();
    const { unit, sandbox, final } = request;
    // Nothing waits from here on: what is read is what is changed.
    const saved = settled(decide(changeOf(unit) as StartedChange), sandbox);
    const next = isNothing(lost) ? saved : withLoss(saved, { sandbox, at: deps.now(), ...lost });
    const outcome = outcomeOf(next, lost);
    const after = final ? withLeft(next, sandbox, outcome) : next;
    changes.update(unit, () => after, { request, outcome });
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
    const { unsaved } = known;
    // Nobody can tell any more that an agent left nothing else there, since the last accepted delivery.
    const isUnknown = !request.nothingRan && !isLost(unsaved);
    return recordGone(request, known, isUnknown ? { ...unsaved, isDataMissing: true } : unsaved);
  }

  /** Not all of it came now. What is recorded, or came before a fall, may be all that there was. */
  async function withoutAll(request: Request, brought: Brought | undefined): Promise<Answer> {
    const { unit, sandbox, final } = request;
    const known = await remembered(request, brought);
    const { decide, unsaved } = known;
    if (!isLost(unsaved)) return record(request, decide, final ? unsaved : nothing);
    // Last of all: it may have ended in the meantime.
    const situation = await deps.sandboxSituation.verify({ resource: sandbox });
    if (situation.kind === "ceased") return recordGone(request, known, unsaved);
    const cause = brought?.failure ? brought.failure.cause : sandboxSilent;
    const risk = await episodes.open(unit, sandbox, { cause, unsaved, decide });
    return { kind: "not-preserved", risk };
  }

  async function save(request: Request, change: Change): Promise<Answer> {
    const { sandbox, final, nothingRan } = request;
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
    return record(
      request,
      (current) => withCommits(decide(current), look),
      // Until it is final, what is in the folder is still there.
      final ? unsavedOf(look, all, true) : nothing,
    );
  }

  async function answerTo(request: Request): Promise<Answer> {
    const { unit, sandbox, final } = request;
    const change = changeOf(unit);
    // After the final one, nothing else runs there. Before it, an answer says nothing of the files.
    const known =
      leftIn(change, sandbox)?.outcome ?? (final ? undefined : answers.preservedIn(request));
    const answer = known === undefined ? await save(request, change) : { kind: known };
    // After a fall in the middle, who asks again pays it.
    await deps.debts.pay(unit, sandbox);
    return answer;
  }

  return (request) => deps.inTurn(request.sandbox, () => answerTo(request));
}
