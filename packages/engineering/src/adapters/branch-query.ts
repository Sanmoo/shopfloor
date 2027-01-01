import type { GitHub } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import { z } from "zod";
import type { CodeHost } from "../application/ports.ts";
import type { PullRequest } from "../domain/pull-request.ts";
import { commitName, findRepository, repositoryName } from "./repository-query.ts";

export const refOf = (branch: string) => `refs/heads/${branch}`;
/** Of the branch `a/b/c`, `refs/heads/a` and `refs/heads/a/b`. While one of them exists, the branch cannot. */
const foldersOf = (branch: string) =>
  branch
    .split("/")
    .slice(0, -1)
    .map((_, last, parts) => refOf(parts.slice(0, last + 1).join("/")));

const queryOf = (folders: readonly string[]) => `
  query ($node: ID!, $ref: String!, $below: String!, $branch: String!, $after: String) {
    rateLimit { cost }
    found: node(id: $node) { ... on Repository {
      nameWithOwner
      ref(qualifiedName: $ref) { target { oid } }
      ${folders.map((ref, n) => `above${n}: ref(qualifiedName: ${JSON.stringify(ref)}) { id }`).join("\n")}
      below: refs(refPrefix: $below, first: 1) { nodes { prefix name } }
      pullRequests(headRefName: $branch, first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          number id url state baseRefName body isCrossRepository
          author { __typename login }
        }
      }
    } }
  }`;

export const stateOf = { OPEN: "open", CLOSED: "closed", MERGED: "merged" } as const;
/** null: it was deleted. */
export const account = z.object({ __typename: z.string(), login: z.string() }).nullable();
/** `slug`: the name of the App. In one of its two interfaces, GitHub writes `[bot]` after it. */
export const isFactory = (author: z.infer<typeof account>, slug: string): boolean =>
  author?.__typename === "Bot" && author.login.replace(/\[bot\]$/, "") === slug;
const pullRequest = z.object({
  number: z.int().positive(),
  id: z.string().min(1),
  url: z.string().min(1),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  baseRefName: z.string(),
  body: z.string(),
  isCrossRepository: z.boolean(),
  author: account,
});
/** With the `above<n>`, which depend on the branch. */
const repository = z.looseObject({
  nameWithOwner: repositoryName,
  ref: z.object({ target: z.object({ oid: commitName }) }).nullable(),
  below: z
    .object({ nodes: z.array(z.object({ prefix: z.string(), name: z.string() })) })
    .nullable(),
  pullRequests: z.object({
    pageInfo: z.discriminatedUnion("hasNextPage", [
      z.object({ hasNextPage: z.literal(false) }),
      z.object({ hasNextPage: z.literal(true), endCursor: z.string() }),
    ]),
    nodes: z.array(pullRequest),
  }),
});

const pullRequestOf = (
  { number, url, author, body, ...found }: z.infer<typeof pullRequest>,
  slug: string,
): PullRequest => ({
  number,
  node: found.id,
  url,
  state: stateOf[found.state],
  base: found.baseRefName,
  // Who edits it in a browser leaves `\r\n`.
  firstLine: body.split(/\r?\n/, 1)[0]!,
  isByFactory: isFactory(author, slug),
  isFromFork: found.isCrossRepository,
});

/** Reads until the last page of the pull requests: before it, one that is missing may only not have come yet. */
export async function readBranch(
  deps: { readonly github: Pick<GitHub, "graphql">; readonly log: Log },
  from: Parameters<CodeHost["read"]>[0] & { readonly slug: string },
): ReturnType<CodeHost["read"]> {
  const { branch, purpose, signal, slug } = from;
  const { node, number } = from.repository;
  const folders = foldersOf(branch);
  const query = queryOf(folders);
  const ref = refOf(branch);
  const pullRequests: PullRequest[] = [];

  async function readFrom(after: string | null): ReturnType<CodeHost["read"]> {
    const variables = { node, ref, below: `${ref}/`, branch, after };
    const request = { purpose, query, variables, signal };
    const answer = await findRepository(deps, String(number), repository, request);
    if (answer.kind !== "found") return answer;
    const { nameWithOwner: name, ref: tip, below, pullRequests: page, ...above } = answer.found;
    pullRequests.push(...page.nodes.map((one) => pullRequestOf(one, slug)));
    if (page.pageInfo.hasNextPage) return await readFrom(page.pageInfo.endCursor);
    const first = below?.nodes[0];
    return {
      kind: "read",
      name,
      tip: tip && tip.target.oid,
      inTheWay:
        folders.find((_, n) => above[`above${n}`]) ??
        (first ? `${first.prefix}${first.name}` : null),
      pullRequests,
    };
  }
  return await readFrom(null);
}
