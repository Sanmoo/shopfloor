import type { GitHub } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import { z } from "zod";
import type { CodeHost } from "../application/ports.ts";
import { type PostedComment, ownAmong } from "../domain/posted-comment.ts";
import type { Written } from "../domain/comment.ts";
import { account, isFactory } from "./branch-query.ts";
import { findRepository, repositoryName } from "./repository-query.ts";

const fields = "id fullDatabaseId body author { __typename login }";
const byNode = `
  query ($node: ID!) {
    rateLimit { cost }
    found: node(id: $node) { ... on IssueComment { ${fields} repository { nameWithOwner } } }
  }`;
/** Each one may have 65 536 characters, and nobody reads an answer with more than 8 MiB. */
const ofPullRequest = `
  query ($node: ID!, $after: String) {
    rateLimit { cost }
    found: node(id: $node) { ... on PullRequest {
      repository { nameWithOwner }
      comments(first: 40, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { ${fields} }
      }
    } }
  }`;

const repository = z.object({ nameWithOwner: repositoryName });
const comment = z.object({
  id: z.string().min(1),
  // It no longer fits in the `Int` of GraphQL, and comes as a text.
  fullDatabaseId: z.string().regex(/^\d+$/),
  body: z.string(),
  author: account,
});
const known = comment.extend({ repository });
const page = z.object({
  repository,
  comments: z.object({
    pageInfo: z.discriminatedUnion("hasNextPage", [
      z.object({ hasNextPage: z.literal(false) }),
      z.object({ hasNextPage: z.literal(true), endCursor: z.string() }),
    ]),
    nodes: z.array(comment),
  }),
});
const writtenOf = ({ id: node, fullDatabaseId, body }: z.infer<typeof comment>): Written => ({
  node,
  number: fullDatabaseId,
  body,
});

/** GitHub says the same of a comment that somebody deleted and of a repository that the App no longer sees. Only the pull request tells one from the other. */
export async function readComment(
  deps: { readonly github: Pick<GitHub, "graphql">; readonly log: Log },
  from: Parameters<CodeHost["readComment"]>[0] & { readonly slug: string },
): ReturnType<CodeHost["readComment"]> {
  const { unit, pullRequest, purpose, signal, slug } = from;
  const about = String(from.repository.number);
  const posted: PostedComment[] = [];

  async function readFrom(after: string | null): ReturnType<CodeHost["readComment"]> {
    const variables = { node: pullRequest, after };
    const request = { purpose, query: ofPullRequest, variables, signal };
    const answer = await findRepository(deps, about, page, request);
    if (answer.kind !== "found") return answer;
    const { comments, repository: place } = answer.found;
    for (const each of comments.nodes)
      posted.push({ ...writtenOf(each), isByFactory: isFactory(each.author, slug) });
    const { pageInfo } = comments;
    if (pageInfo.hasNextPage) return await readFrom(pageInfo.endCursor);
    return {
      kind: "read",
      name: place.nameWithOwner,
      linked: null,
      others: ownAmong(posted, unit),
    };
  }

  if (from.comment === null) return await readFrom(null);
  const variables = { node: from.comment };
  const request = { purpose, query: byNode, variables, signal };
  const answer = await findRepository(deps, about, known, request);
  if (answer.kind === "no-access") return await readFrom(null);
  if (answer.kind !== "found") return answer;
  const { nameWithOwner: name } = answer.found.repository;
  return { kind: "read", name, linked: writtenOf(answer.found), others: [] };
}
