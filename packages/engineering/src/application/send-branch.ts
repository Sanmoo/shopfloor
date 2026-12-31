import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { WorkAuthorization } from "../api/work-authorization.ts";
import type { Change } from "../domain/change.ts";
import {
  noAccess,
  noAnswer,
  otherRepository,
  providerRefused,
  workflowChangedHere,
  workflowChangedOnTarget,
} from "../domain/fact.ts";
import {
  attempted,
  confirmedTip,
  type End,
  looked,
  type Publication,
} from "../domain/publication.ts";
import {
  endAfter,
  endBefore,
  type Leave,
  nameRefused,
  type Problem,
  problemHere,
  problemInVersion,
} from "../domain/publish-checks.ts";
import type {
  ChangeRepository,
  CodeHost,
  LocalRepositories,
  PublicationRepository,
} from "./ports.ts";

/** Without the one that only a reading explains. */
type Pushed = Exclude<Awaited<ReturnType<CodeHost["push"]>>, { readonly kind: "moved" }>;
/** What nobody learned anything from. */
const inconclusive: ReadonlySet<End["kind"]> = new Set(["waits", "withheld", "uncertain"]);
const longestMessage = 1500;

/** One look of the calendar at the branch of a publication: checks and sends it, or finds out what became of the last sending. */
export function createSendBranch(deps: {
  readonly publications: Omit<PublicationRepository, "damaged">;
  readonly changes: Pick<ChangeRepository, "find">;
  readonly repositories: Pick<LocalRepositories, "has" | "check" | "faultsIn" | "workflowsIn">;
  readonly codeHost: Pick<CodeHost, "read" | "push">;
  readonly operatingCondition: OperatingCondition;
  readonly workAuthorization: WorkAuthorization;
  readonly now: () => string;
}) {
  const { publications, changes, repositories, codeHost, now } = deps;
  const { operatingCondition, workAuthorization } = deps;

  async function isWithheld(act: "effect" | "reconcile"): Promise<boolean> {
    return (await operatingCondition.check({ act })).kind === "withheld";
  }

  /** Asks both together. Who asks reads the Change after the answers, and waits for nothing until it is done. */
  async function askLeave({ unit, run }: Publication): Promise<Leave> {
    const [stops, authorization] = await Promise.all([
      isWithheld("effect"),
      workAuthorization.forRunEffect({ unit, run }),
    ]);
    return { isWithheld: stops, authorization };
  }

  /** What `git` says of the version here. Throws when it does not say it: nothing leaves, and the team sees why. */
  async function study({ identity, startCommit }: Change, unit: string, commit: string) {
    const { number } = identity!;
    const range = { number, commit, without: startCommit! };
    // Without the folder, `git` does not even begin.
    if (!repositories.has(number)) return { problem: problemInVersion([], false), paths: [] };
    const faults = await repositories.faultsIn(range);
    const emergencies = faults.kind === "read" ? faults.emergencies : [];
    const checked = await repositories.check({ number, unit, commit, startCommit: startCommit! });
    const problem = problemInVersion(emergencies, checked.kind !== "damaged");
    if (problem) return { problem, paths: [] };
    const workflows = await repositories.workflowsIn(range);
    if (faults.kind === "failed" || checked.kind === "failed" || workflows.kind === "failed")
      throw new Error(`nobody could say here what the version ${commit} has`);
    return { problem: null, paths: workflows.paths };
  }

  /** Where the branch is, after a sending whose end nobody knows. */
  async function reconcile(
    { asked }: Publication,
    change: Change,
    expected: string | null,
    signal: AbortSignal,
  ): Promise<End> {
    const { branch, identity } = change;
    const from = { repository: identity!, branch, purpose: "reconciliation", signal } as const;
    const seen = await codeHost.read(from);
    if (seen.kind !== "read") return { kind: "uncertain" };
    return endAfter(asked.version, expected, seen.tip);
  }

  /** `notSent`: why, when nothing left. `paths`: the workflows that the change itself alters. */
  function endOf(
    pushed: Pushed,
    notSent: Problem,
    { base }: Change,
    paths: readonly string[],
  ): End {
    switch (pushed.kind) {
      case "confirmed":
      case "uncertain":
        return { kind: pushed.kind };
      case "name-taken":
        return nameRefused(pushed.reference);
      case "workflow-refused": {
        const { path } = pushed;
        const isHere = paths.includes(path);
        const fact = isHere ? workflowChangedHere(path) : workflowChangedOnTarget(path, base);
        return { kind: "refused", fact, details: null };
      }
      case "refused": {
        const message = pushed.message.slice(-longestMessage);
        return { kind: "refused", fact: providerRefused, details: { kind: "message", message } };
      }
      case "other-repository":
        return { kind: "held", fact: otherRepository, details: null };
      case "withheld":
      case "limited":
      case "not-sent":
        return notSent;
    }
  }

  async function send(id: string, publication: Publication, signal: AbortSignal): Promise<End> {
    const { unit } = publication;
    const leave = await askLeave(publication);
    const change = changes.find(unit)!;
    const here = problemHere(change, publication, leave);
    if (here) return here;
    const commit = publication.asked.version!;
    const { problem, paths } = await study(change, unit, commit);
    if (problem) return problem;
    const { identity, branch } = change;
    const from = { repository: identity!, branch, purpose: "verification", signal } as const;
    const seen = await codeHost.read(from);
    // The access may come back.
    if (seen.kind !== "read")
      return { kind: "waits", fact: seen.kind === "no-access" ? noAccess : noAnswer };
    const ofUnit = publications.ofUnit(unit);
    const before = endBefore(change, publication, ofUnit, seen);
    if (before) return before;
    const expected = confirmedTip(ofUnit);

    let notSent: Problem = { kind: "waits", fact: noAnswer };
    const pushed = await codeHost.push({
      repository: { number: identity!.number, name: seen.name },
      branch,
      commit,
      expected,
      signal,
      async confirm() {
        const last = await askLeave(publication);
        const problem = problemHere(changes.find(unit)!, publication, last);
        notSent = problem ?? notSent;
        if (problem || signal.aborted) return false;
        publications.update(id, (current) => attempted(current, expected));
        return true;
      },
    });
    if (pushed.kind === "moved") return await reconcile(publication, change, expected, signal);
    return endOf(pushed, notSent, change, paths);
  }

  async function lookAt(id: string, signal: AbortSignal): Promise<End> {
    const publication = publications.find(id)!;
    const { sending } = publication.branch;
    if (sending === null) return await send(id, publication, signal);
    if (await isWithheld("reconcile")) return { kind: "withheld" };
    return await reconcile(publication, changes.find(publication.unit)!, sending.expected, signal);
  }

  return async (
    id: string,
    place: number,
    signal: AbortSignal,
  ): Promise<{ readonly waitSeconds: number } | undefined> => {
    const end = await lookAt(id, signal);
    // The stop cut it: the next start looks at once.
    if (signal.aborted && inconclusive.has(end.kind)) return undefined;
    publications.update(id, (current) => looked(current, place, end, now()));
    return end.kind === "withheld" ? { waitSeconds: 60 } : undefined;
  };
}
