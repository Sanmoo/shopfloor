import type { GitHub } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import { z } from "zod";
import type { Targets } from "../application/ports.ts";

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

const denials = new Set(["NOT_FOUND", "FORBIDDEN"]);
const repository = z.object({
  databaseId: z.int().positive(),
  id: z.string().min(1),
  // It becomes part of an address.
  nameWithOwner: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  ref: z.object({ id: z.string() }).nullable(),
});
const typeOfError = z.string().optional().catch(undefined);
const failure = z.object({ errors: z.array(z.object({ type: typeOfError })).min(1) });
const answer = z.object({ data: z.object({ found: repository.nullable() }) });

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
    const reply = await github.graphql({
      purpose: "verification",
      ...(node === null
        ? { query: byName, variables: { owner, name, ref } }
        : { query: byNode, variables: { node, ref } }),
    });
    if (reply.kind !== "answered") return { kind: "inconclusive" };
    if (reply.status === 403) return { kind: "no-access" };
    // With an error, a null in the data does not mean that it does not exist.
    const { data: broken } = failure.safeParse(reply.body);
    if (broken) {
      const isDenied = broken.errors.some(({ type = "" }) => denials.has(type));
      return { kind: isDenied ? "no-access" : "inconclusive" };
    }
    const { data: whole, error } = answer.safeParse(reply.body);
    if (error) {
      log({ code: "unexpected-answer", repository: target.repository, error });
      return { kind: "inconclusive" };
    }
    const { found } = whole.data;
    if (found === null) return { kind: "no-access" };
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
