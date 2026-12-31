import type { CandidateTargets, FolderRead, NotRead } from "../../src/application/ports.ts";

/** What GitHub has, and what it lets the App see. A repository that is not here does not exist. */
export type CandidateState = {
  permissions: Record<string, string> | null;
  repositories: Record<
    string,
    | {
        isArchived?: boolean;
        hasApp?: boolean | NotRead;
        /** What each one has in the folder. */
        branches: Record<string, FolderRead>;
      }
    | NotRead
  >;
};

export function candidateTargetsIn({
  permissions,
  repositories,
}: CandidateState): CandidateTargets {
  return {
    async look(asked) {
      const found = asked.map(({ repository: name, branch }) => {
        const one = repositories[name];
        if (one === undefined) return { kind: "missing" } as const;
        if ("kind" in one) return one;
        const { isArchived = false, hasApp = true } = one;
        return {
          kind: "found",
          name,
          isArchived,
          hasApp,
          hasBranch: branch in one.branches,
        } as const;
      });
      return { permissions, repositories: found };
    },
    async readFolder({ name, branch }) {
      const one = repositories[name];
      if (one === undefined || "kind" in one) throw new Error(`nobody saw ${name}`);
      return one.branches[branch]!;
    },
  };
}
