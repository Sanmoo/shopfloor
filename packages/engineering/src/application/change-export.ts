import type { ChangeExport, ExportedReference } from "../api/change-export.ts";
import { rolesIn } from "../domain/exported.ts";
import { keptBy } from "../domain/inspection.ts";
import { unitRef } from "../domain/repository.ts";
import type { ChangeRepository, CommitExports, LocalRepositories } from "./ports.ts";

/** Where the commits of a unit are, and where they begin. */
type Start = { readonly number: number; readonly unit: string; readonly startCommit: string };

/** Reads only what is in this machine, and changes nothing: it works after the end of the unit, and before `recover`. */
export function createChangeExport(deps: {
  readonly changes: Pick<ChangeRepository, "read">;
  readonly repositories: Pick<LocalRepositories, "has" | "check" | "faultsIn">;
  readonly commitExports: CommitExports;
}): ChangeExport {
  const { changes, repositories, commitExports } = deps;

  /** The ones that are not there, with all that they have. */
  async function missingOf(from: Start, commits: readonly string[]): Promise<readonly string[]> {
    // The folder may have been deleted, and another unit may have brought it again from GitHub, which never had these commits.
    if (!repositories.has(from.number)) return commits;
    const missing: string[] = [];
    for (const commit of commits) {
      const { kind } = await repositories.check({ ...from, commit });
      if (kind === "failed") throw new Error(`nobody knows whether the commit ${commit} is whole`);
      if (kind === "damaged") missing.push(commit);
    }
    return missing;
  }

  /** Whether a commit of the Factory is in it, also behind the ones that the agent made later. */
  async function hasEmergency({ number, startCommit }: Start, commit: string): Promise<boolean> {
    const faults = await repositories.faultsIn({ number, commit, without: startCommit });
    if (faults.kind === "failed") throw new Error(`nobody knows what the commit ${commit} has`);
    return faults.emergencies.length > 0;
  }

  async function referencesFrom(
    from: Start,
    base: string,
    all: ReturnType<typeof rolesIn>,
    missing: readonly string[],
  ): Promise<readonly ExportedReference[]> {
    const isThere = (commit: string) => !missing.includes(commit);
    const roles = [...all].filter(([commit]) => isThere(commit));
    const kept = await commitExports.list({
      ...from,
      base,
      known: roles.map(([commit]) => commit),
    });
    const leaving = [
      ...roles.filter(([commit]) => kept.commits.includes(commit)),
      // A fall came before their record, or a later point took their place.
      ...kept.others.filter(isThere).map((commit) => [commit, "loose"] as const),
    ];
    const references: ExportedReference[] = [];
    for (const [commit, role] of leaving) {
      // The checks refuse a version with a commit of the Factory.
      const incomplete =
        role === "loose" || (role === "progress" && (await hasEmergency(from, commit)));
      references.push({ name: unitRef({ unit: from.unit, commit }), commit, role, incomplete });
    }
    return references;
  }

  return {
    async exportCommits({ unit, into }) {
      if (!(await commitExports.isFolder(into))) return { kind: "not-a-folder" };
      const change = changes.read(unit);
      if (change === undefined) return { kind: "unknown-unit" };
      if (change === "damaged") return { kind: "unreadable" };
      const { base, identity, startCommit } = change;
      // No sandbox ever got its code.
      if (startCommit === null) return { kind: "nothing-kept" };
      const from = { number: identity!.number, unit, startCommit };
      // The start is one of them. So is what a later point took the place of, which has no role.
      const kept = keptBy({ ...change, startCommit });
      const missing = await missingOf(from, kept);
      const references = missing.includes(startCommit)
        ? []
        : await referencesFrom(from, base, rolesIn(change), missing);
      if (references.length === 0) {
        const isLost = missing.some((commit) => commit !== startCommit);
        return { kind: isLost ? "commits-missing" : "nothing-kept" };
      }
      const names = references.map(({ name }) => name);
      const written = await commitExports.write({ ...from, names, into });
      if (written.kind !== "written") return written;
      return { kind: "exported", file: written.file, dependsOn: startCommit, references, missing };
    },
  };
}
