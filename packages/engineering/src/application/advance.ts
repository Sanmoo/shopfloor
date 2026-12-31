import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { WorkAuthorization } from "../api/work-authorization.ts";
import type { Change } from "../domain/change.ts";
import { appliedDefinitionUnreadable, noAccess, noAnswer } from "../domain/fact.ts";
import { attempted, type End, looked, type Publication } from "../domain/publication.ts";
import {
  endBefore,
  type Leave,
  type Problem,
  problemHere,
  problemInVersion,
  problemInWorkflow,
} from "../domain/publish-checks.ts";
import type { createSettle } from "./settle.ts";
import type {
  ChangeRepository,
  CodeHost,
  LocalRepositories,
  PublicationRepository,
} from "./ports.ts";

/** All that a sending has, when only the last question is missing. */
export type Ready = {
  readonly publication: Publication;
  readonly change: Change;
  readonly repository: Parameters<CodeHost["push"]>[0]["repository"];
  /** Where the branch is. null: it does not exist. */
  readonly expected: string | null;
  /** The workflows that the version changes. */
  readonly workflows: readonly string[];
  /** Asks, and records the attempt. */
  readonly confirm: () => Promise<boolean>;
  readonly signal: AbortSignal;
};
/** One of the two things that a publication sends. */
export type Sender = {
  /** `waits`: nothing left. */
  send(what: Ready): Promise<End>;
  /** What became of the last sending. Sends nothing. */
  find(publication: Publication, change: Change, signal: AbortSignal): Promise<End>;
};

/** What nobody learned anything from. */
const inconclusive: ReadonlySet<End["kind"]> = new Set([
  "waits",
  "withheld",
  "uncertain",
  "unread",
]);

/** One look at what is missing of a publication: checks and sends it, or finds out what became of the last sending. */
export function createAdvance(deps: {
  readonly publications: Pick<PublicationRepository, "find" | "update" | "ofUnit">;
  readonly changes: Pick<ChangeRepository, "find">;
  readonly repositories: Pick<LocalRepositories, "has" | "check" | "faultsIn" | "workflowsIn">;
  readonly codeHost: Pick<CodeHost, "read">;
  readonly settle: ReturnType<typeof createSettle>;
  readonly sendBranch: Sender;
  readonly openPullRequest: Sender;
  readonly definitionContent: DefinitionContent;
  readonly operatingCondition: OperatingCondition;
  readonly workAuthorization: WorkAuthorization;
  readonly now: () => string;
}) {
  const { publications, changes, repositories, codeHost, settle, now } = deps;
  const { definitionContent, operatingCondition, workAuthorization } = deps;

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

  /** The Definition that is applied now says it, and not the one of the unit. */
  async function checkWorkflows(change: Change, [path]: readonly string[]) {
    if (path === undefined) return null;
    const applied = await definitionContent.applied();
    const known = applied.kind === "applied" ? await definitionContent.read(applied) : applied;
    return known.kind === "read"
      ? problemInWorkflow(change, path, known.definition.targets)
      : ({ kind: "waits", fact: appliedDefinitionUnreadable } as const);
  }

  async function send(id: string, publication: Publication, signal: AbortSignal): Promise<End> {
    const { unit, asked } = publication;
    const isBranch = publication.pullRequest === null;
    const leave = await askLeave(publication);
    const change = changes.find(unit)!;
    const here = problemHere(change, publication, leave);
    if (here) return here;
    const { problem, paths } = await study(change, unit, asked.version!);
    if (problem) return problem;
    const { identity, branch } = change;
    const from = { repository: identity!, branch, purpose: "verification", signal } as const;
    const seen = await codeHost.read(from);
    // The access may come back.
    if (seen.kind !== "read")
      return { kind: "waits", fact: seen.kind === "no-access" ? noAccess : noAnswer };
    const known = { own: settle(unit), ofUnit: publications.ofUnit(unit) };
    const before = endBefore(change, publication, known, seen, now());
    if (before) return before;
    const refused = isBranch ? await checkWorkflows(change, paths) : null;
    if (refused) return refused;

    const expected = known.own.tip;
    let changed: Problem | null = null;
    const end = await (isBranch ? deps.sendBranch : deps.openPullRequest).send({
      publication,
      change,
      repository: { number: identity!.number, name: seen.name },
      expected,
      workflows: paths,
      signal,
      async confirm() {
        const last = await askLeave(publication);
        changed = problemHere(changes.find(unit)!, publication, last);
        if (changed || signal.aborted) return false;
        publications.update(id, (current) => attempted(current, now(), expected));
        return true;
      },
    });
    return changed ?? end;
  }

  async function lookAt(id: string, signal: AbortSignal): Promise<End> {
    const publication = publications.find(id)!;
    const { unit, branch, pullRequest } = publication;
    if ((pullRequest ?? branch).sending === null) return await send(id, publication, signal);
    if (await isWithheld("reconcile")) return { kind: "withheld" };
    const sender = pullRequest ? deps.openPullRequest : deps.sendBranch;
    return await sender.find(publication, changes.find(unit)!, signal);
  }

  /** `place`: of the calendar. null: only a reading, which somebody asked for. */
  return async (
    id: string,
    place: number | null,
    signal: AbortSignal,
  ): Promise<{ readonly waitSeconds: number } | undefined> => {
    const { unit } = publications.find(id)!;
    const { linked } = settle(unit);
    const end = await lookAt(id, signal);
    // The stop cut it: the next start looks at once.
    if (signal.aborted && inconclusive.has(end.kind)) return undefined;
    const { branch } = changes.find(unit)!;
    // The unit never has another pull request.
    const isAll = end.kind === "confirmed" && linked !== null;
    const known = isAll ? ({ kind: "linked", branch, pullRequest: linked } as const) : end;
    publications.update(id, (current) => looked(current, place, known, now()));
    settle(unit);
    return end.kind === "withheld" ? { waitSeconds: 60 } : undefined;
  };
}
