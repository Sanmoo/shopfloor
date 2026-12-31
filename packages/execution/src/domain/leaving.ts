import type { Position } from "../api/types.ts";
import { isBeingLeft, riskIn } from "./cessation.ts";
import { isCeasing } from "./invocation.ts";
import { isUnderWay } from "./publication.ts";
import { isStopped, needsAgent } from "./preparation.ts";
import { levelNow, mayJudge, type Restriction } from "./recording.ts";
import type { Occurrence, Run } from "./run.ts";
import { isSandboxOver, mustSave } from "./saving.ts";

/** Whether the start of this Controller tries once an activity that stopped because of a defect, and did not get to its end yet. */
type IsTrying = (position: Position) => boolean;

/** Whether something may begin after what is over. To publish uses no sandbox, but what comes after it may need one. */
function mayGoOn(run: Run, restriction: Restriction, isTrying: IsTrying): boolean {
  if (levelNow(run, restriction) !== "free") return false;
  return run.occurrences.some((each) => {
    const { position, delivery, publication } = each;
    if (needsAgent(run, each))
      return !isStopped(run, position, isTrying(position) ? "run-activity" : null);
    const isDue =
      delivery?.judgement?.kind === "approved" || (publication && publication.phase !== "applied");
    return isDue === true && !isStopped(run, position, null);
  });
}

function mustLeave(run: Run, restriction: Restriction, isTrying: IsTrying): boolean {
  const { occurrences, stops, level } = run;
  const isUnjudged = ({ position, attempt, delivery }: Occurrence) =>
    delivery?.judgement === null && mayJudge(run, restriction, { position, attempt });
  if (occurrences.some(isUnjudged)) return false;
  if (isSandboxOver(run)) return true;
  // Its next answer lets go of the environment. While the Installation stops, none comes.
  if (!restriction.finish && occurrences.some(isUnderWay)) return false;
  if (level.level === "ended") return true;
  // Only the team says what becomes of work that nobody could bring.
  if (stops.some(({ causes }) => causes.some(({ code }) => code === "not-preserved"))) return false;
  return !mayGoOn(run, restriction, isTrying);
}

/**
 * What becomes of the environment of a run. `leave`: nothing begins with it any more, or its sandbox does not serve. `preserve`: the sandbox goes on, and
 * what the last agent did is only there. null: it stays as it is, or the team has to say something first.
 */
export function nextOfEnvironment(
  run: Run,
  restriction: Restriction,
  isTrying: IsTrying,
): "leave" | "preserve" | null {
  const { allocation, sandbox, invocations, level } = run;
  // What was begun goes on to its end.
  if (isBeingLeft(run)) return riskIn(sandbox!) && level.level !== "ended" ? null : "leave";
  const hasEnvironment = allocation !== null || sandbox !== null;
  if (!hasEnvironment || invocations.some(isCeasing)) return null;
  if (mustLeave(run, restriction, isTrying)) return "leave";
  return mustSave(run) ? "preserve" : null;
}
