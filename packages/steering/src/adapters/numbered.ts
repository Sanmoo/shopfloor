import type { GitHub } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import { z } from "zod";
import type { Tracker } from "../application/ports.ts";
import {
  answerShape,
  digits,
  isDeleted,
  isTransferred,
  repositoryName,
  repositoryNumber,
} from "./answers.ts";
import { numberedQuery } from "./queries.ts";
import { refusalOf } from "./refusal.ts";

const purpose = "agent-read";
const failed = { kind: "failed", notBefore: null } as const;

const written = {
  // null: the account was deleted.
  author: z.object({ __typename: z.string(), login: z.string() }).nullable(),
  authorAssociation: z.string(),
  body: z.string(),
};
const pullRequest = z.object({ __typename: z.literal("PullRequest") });
const issue = z.object({
  __typename: z.literal("Issue"),
  ...written,
  number: z.int().positive(),
  title: z.string(),
  state: z.enum(["OPEN", "CLOSED"]),
  stateReason: z.string().nullable(),
  url: z.string().min(1),
  repository: z.object({ databaseId: repositoryNumber, nameWithOwner: repositoryName }),
  comments: z.object({
    totalCount: z.int().nonnegative(),
    pageInfo: z.object({ hasPreviousPage: z.boolean(), startCursor: z.string().nullable() }),
    nodes: z.array(z.object({ ...written, fullDatabaseId: digits, createdAt: z.iso.datetime() })),
  }),
});
const sourceShape = z.object({
  nameWithOwner: repositoryName,
  // Without them, every issue comes null, as one that does not exist.
  hasIssuesEnabled: z.literal(true),
  item: z.discriminatedUnion("__typename", [pullRequest, issue]).nullable(),
});

type Written = Pick<z.infer<typeof issue>, "author" | "authorAssociation">;
const personOf = ({ author, authorAssociation: association }: Written) => ({
  author: author?.login ?? "ghost",
  isPerson: author?.__typename === "User",
  association,
});

/** `closed (not planned)`. The reason of an open one is that it was closed before. */
const stateOf = ({ state, stateReason }: z.infer<typeof issue>): string =>
  state === "OPEN" || stateReason === null
    ? state.toLowerCase()
    : `closed (${stateReason.toLowerCase().replaceAll("_", " ")})`;

function contentOf(item: z.infer<typeof issue>) {
  const { number, title, url, body, repository } = item;
  const { totalCount: total, pageInfo, nodes } = item.comments;
  return {
    repository: repository.databaseId,
    name: repository.nameWithOwner,
    number,
    title,
    state: stateOf(item),
    url,
    body,
    opener: personOf(item),
    comments: nodes.map((comment) => ({
      ...personOf(comment),
      // GitHub counts them up, and all of them fit in a number.
      id: Number(comment.fullDatabaseId),
      createdAt: comment.createdAt,
      body: comment.body,
    })),
    total,
    before: pageInfo.hasPreviousPage ? pageInfo.startCursor : null,
  };
}

/** Reads for the agents, by the number of an item in one repository. */
export function numberedAccess({
  github,
  log,
}: {
  readonly github: GitHub;
  readonly log: Log;
}): Pick<Tracker, "readNumbered" | "readAbsence"> {
  return {
    async readNumbered({ node, number, before, signal }) {
      const query = numberedQuery(node, number, before);
      const reply = await github.graphql({ purpose, ...query, signal });
      if (reply.kind !== "answered") return refusalOf(reply, log);
      const { status, body, sentAt } = reply;
      const { data: answer, error: strange } = answerShape.safeParse(body);
      const { data: source, error } = sourceShape.safeParse(answer?.data["source"]);
      // GitHub also says so of an issue that was transferred or deleted.
      const isMissing = ({ type, path }: { type?: string | undefined; path: unknown[] }) =>
        type === "NOT_FOUND" && path.join() === "source,item";
      const problems = answer?.errors.filter((problem) => !isMissing(problem)) ?? [];
      if (source === undefined || problems.length > 0) {
        log({ code: "item-not-read", node, number, status, problems, error: strange ?? error });
        return failed;
      }
      const { item, nameWithOwner: name } = source;
      if (item === null) return { kind: "missing", name };
      if (item.__typename === "PullRequest") return { kind: "not-an-issue" };
      return { kind: "read", sentAt, ...contentOf(item) };
    },

    async readAbsence({ name, number, signal }) {
      const path = `/repos/${name}/issues/${number}`;
      const reply = await github.rest({ purpose, method: "GET", path, signal });
      if (reply.kind !== "answered") return refusalOf(reply, log);
      const { status, body } = reply;
      if (isTransferred(status, body)) return { kind: "outside-source" };
      if (status === 404 || isDeleted(status, body)) return { kind: "not-found" };
      log({ code: "item-not-read", ticket: `${name}#${number}`, status });
      return failed;
    },
  };
}
