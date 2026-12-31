import type { ChangeTools } from "@factory/execution/api/change-tools";
import type { ToolAnswer } from "@factory/execution/api/types";
import type { StartedChange } from "../domain/delivery.ts";
import {
  glanceAt,
  leftIn,
  lookIn,
  nothing,
  tipsOf,
  unsavedOf,
  withCommits,
} from "../domain/episode.ts";
import { type Fact, sandboxSilent, shortOf } from "../domain/fact.ts";
import { keptBy } from "../domain/inspection.ts";
import { workIn } from "../domain/preservation.ts";
import type { Debts } from "./debts.ts";
import type { Episodes } from "./episodes.ts";
import type { InTurn } from "./in-turn.ts";
import type { AnswerRecords, ChangeRepository, SandboxWorkspace } from "./ports.ts";
import type { Decide, Receiving } from "./receiving.ts";
import type { ThreeSteps } from "./three-steps.ts";

type Request = Parameters<ChangeTools["requestPreservation"]>[0];

/** The agent waits for 5 minutes at most. */
const longestAnswer = 290_000;
/** Of each thing that is asked to the sandbox. */
const stepSeconds = 60;

const notNow: ToolAnswer = {
  kind: "tool-error",
  text: "Your commits could not be saved now. Go on, and try again later.",
};

/** Saves the commits that the agent made until now, while it goes on. Nobody looks at the files. */
export function createRequestPreservation(deps: {
  readonly changes: Pick<ChangeRepository, "find" | "update">;
  readonly answers: Pick<AnswerRecords, "toldIn">;
  readonly receiving: Receiving;
  readonly episodes: Episodes;
  readonly debts: Pick<Debts, "pay">;
  readonly workspace: Pick<SandboxWorkspace, "tips">;
  readonly inTurn: InTurn;
  readonly threeSteps: ThreeSteps;
  readonly elapsed: () => number;
  /** Whether it ended within this time. */
  readonly endsWithin: (ms: number, ended: Promise<void>) => Promise<boolean>;
}): ChangeTools["requestPreservation"] {
  const { changes, answers, receiving, episodes, workspace } = deps;

  function preparedChange({ unit, sandbox }: Request): StartedChange {
    const change = changes.find(unit);
    if (change === undefined || workIn(change, sandbox) === undefined)
      throw new Error(`the sandbox ${sandbox} has no code of the unit ${unit}`);
    return change as StartedChange;
  }

  /** The agent already read the first answer. What came after it counts all the same. */
  async function record(request: Request, decide: Decide, told: ToolAnswer): Promise<ToolAnswer> {
    const { unit, sandbox } = request;
    const known = answers.toldIn(request);
    changes.update(
      unit,
      (current) => decide(current as StartedChange),
      known === undefined ? { request, told } : undefined,
    );
    await deps.debts.pay(unit, sandbox);
    return known ?? told;
  }

  async function fail(request: Request, cause: Fact): Promise<ToolAnswer> {
    episodes.mayRecord();
    const { unit, sandbox } = request;
    const known = answers.toldIn(request);
    if (known !== undefined) return known;
    const change = preparedChange(request);
    // It was let go of in the meantime, with an outcome for all that it had.
    if (leftIn(change, sandbox) !== undefined) return notNow;
    const look = lookIn(change, sandbox);
    const unsaved = look
      ? unsavedOf(look, { tips: [], commits: [] }, false)
      : { ...nothing, isDataMissing: true };
    await episodes.open(unit, sandbox, {
      cause,
      unsaved,
      decide: (current) => current,
      isActive: true,
    });
    return await record(request, (current) => current, notNow);
  }

  async function save(request: Request, lastAt: number): Promise<ToolAnswer> {
    const { unit, sandbox } = request;
    const known = answers.toldIn(request);
    if (known !== undefined) return known;
    const change = preparedChange(request);
    if (leftIn(change, sandbox) !== undefined) return notNow;
    const where = { sandbox, branch: change.branch, known: keptBy(change), seconds: stepSeconds };
    const read = await deps.threeSteps(() => workspace.tips(where), lastAt);
    if (read.kind !== "read") return await fail(request, sandboxSilent);
    const look = glanceAt(sandbox, read.tips);
    episodes.note(unit, look);
    const hurry = { seconds: stepSeconds, lastAt };
    const received = await receiving.receive(request, change, tipsOf(look), hurry);
    if (received.kind !== "kept")
      // Without a cause, nothing says that they will not come.
      return received.cause === null ? notNow : await fail(request, received.cause);

    const apply = await receiving.applied(change, look, true);
    episodes.mayRecord();
    // Nothing waits from here on: what is told is what is recorded.
    const before = preparedChange(request);
    const last = keptBy(apply(before))
      .filter((commit) => !keptBy(before).includes(commit))
      .at(-1);
    const text =
      last === undefined ? "There is nothing new to save." : `Saved up to commit ${shortOf(last)}.`;
    const decide: Decide = (current) => withCommits(apply(current), look);
    return await record(request, decide, { kind: "answered", text });
  }

  return async (request) => {
    const lastAt = deps.elapsed() + longestAnswer - stepSeconds * 1000;
    const work = deps.inTurn(request.sandbox, () => save(request, lastAt));
    const ended = work.then(
      () => undefined,
      // Who asked receives it, unless it already has an answer.
      () => undefined,
    );
    if (await deps.endsWithin(longestAnswer, ended)) return await work;
    // It keeps its turn until it ends, because what it began may still run there.
    return await fail(request, sandboxSilent);
  };
}
