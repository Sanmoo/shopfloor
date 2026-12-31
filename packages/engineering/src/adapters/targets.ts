import type { GitHub } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import { z } from "zod";
import type { Targets } from "../application/ports.ts";
import { findRepository, repositoryName } from "./repository-query.ts";

const fields = `
  fragment Target on Repository {
    databaseId
    id
    nameWithOwner
    ref(qualifiedName: $ref) { id }
  }`;
const byName = `
  query ($owner: String!, $name: String!, $ref: String!) {
    rateLimit { cost }
    found: repository(owner: $owner, name: $name) { ...Target }
  }${fields}`;
const byNode = `
  query ($node: ID!, $ref: String!) {
    rateLimit { cost }
    found: node(id: $node) { ...Target }
  }${fields}`;

const repository = z.object({
  databaseId: z.int().positive(),
  id: z.string().min(1),
  nameWithOwner: repositoryName,
  ref: z.object({ id: z.string() }).nullable(),
});

export function createTargets({
  github,
  log,
}: {
  github: Pick<GitHub, "graphql" | "permissions">;
  log: Log;
}): Targets {
  /** The repositories whose last reading was refused, by the name the team wrote. */
  const refused = new Set<string>();

  async function read(target: Parameters<Targets["find"]>[0]): ReturnType<Targets["find"]> {
    const [owner, name] = target.repository.split("/");
    const { node } = target;
    const ref = `refs/heads/${target.branch}`;
    const answer = await findRepository({ github, log }, target.repository, repository, {
      purpose: "verification",
      ...(node === null
        ? { query: byName, variables: { owner, name, ref } }
        : { query: byNode, variables: { node, ref } }),
    });
    if (answer.kind === "limited") return { kind: "inconclusive" };
    if (answer.kind !== "found") return { kind: answer.kind };
    const { found } = answer;
    if (found.ref === null) return { kind: "target-missing" };
    const { databaseId: number, id, nameWithOwner } = found;
    return { kind: "found", repository: { number, node: id, name: nameWithOwner } };
  }

  return {
    async find(target) {
      // The token in memory may be older than the access that the team has just given. Without a new
      // one, the reading itself says why.
      if (refused.delete(target.repository)) await github.permissions();
      const found = await read(target);
      if (found.kind === "no-access") refused.add(target.repository);
      return found;
    },
  };
}
