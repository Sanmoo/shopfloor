import type { World } from "@factory/shared/github-fake";
import type { Targets } from "../../src/application/ports.ts";

/** What GitHub has. A test acts on it as who acts there: it renames a repository, or deletes a branch. */
export type GitHubState = {
  repositories: {
    number: number;
    node: string;
    name: string;
    /** The tip of each one. */
    branches: Record<string, string>;
  }[];
  /** Nothing can be read now. */
  isDown: boolean;
};

export const byName = ({ repositories }: GitHubState, name: string) =>
  repositories.find((repository) => repository.name.toLowerCase() === name.toLowerCase());
const byNode = ({ repositories }: GitHubState, node: string) =>
  repositories.find((repository) => repository.node === node);

/** As the application sees it. */
export function targetsIn(state: GitHubState): Targets {
  return {
    async find({ repository, node, branch }) {
      if (state.isDown) return { kind: "inconclusive" };
      const found = node === null ? byName(state, repository) : byNode(state, node);
      if (found === undefined) return { kind: "no-access" };
      const { branches, ...identity } = found;
      if (!(branch in branches)) return { kind: "target-missing" };
      return { kind: "found", repository: identity };
    },
  };
}

/** As it answers over HTTP. */
export function worldOf(state: GitHubState): World {
  const answer = (found: GitHubState["repositories"][number] | undefined) =>
    found && {
      __typename: "Repository",
      databaseId: found.number,
      id: found.node,
      nameWithOwner: found.name,
      ref: ({ qualifiedName }: { qualifiedName: string }) =>
        qualifiedName.replace("refs/heads/", "") in found.branches
          ? { id: `ref of ${qualifiedName}` }
          : null,
    };
  return {
    rest: () => {
      throw new Error("nobody asks by REST");
    },
    graphql: {
      query: {
        repository: ({ owner, name }: { owner: string; name: string }) =>
          answer(byName(state, `${owner}/${name}`)),
        node: ({ id }: { id: string }) => answer(byNode(state, id)),
      },
      mutation: {},
    },
  };
}
