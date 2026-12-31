import type { Log } from "@factory/shared/log";
import { z } from "zod";
import type { Batch, ReadItem, SourceToRead } from "../application/ports.ts";
import type { Authorship, Person } from "../domain/ticket/authorship.ts";

// It becomes part of an address.
export const repositoryName = z.string().regex(/^[\w.-]+\/[\w.-]+$/);
export const repositoryNumber = z.int().positive();
const problem = z.looseObject({
  type: z.string().optional(),
  path: z.array(z.union([z.string(), z.number()])).min(1),
});
/** Without a path, nobody knows what a problem is about, and nothing of the answer counts. */
export const answerShape = z.object({
  data: z.record(z.string(), z.unknown()),
  errors: z.array(problem).default([]),
});
const sourceShape = z.object({
  id: z.string().min(1),
  databaseId: repositoryNumber,
  nameWithOwner: repositoryName,
  hasIssuesEnabled: z.boolean(),
  issues: z
    .object({
      nodes: z.array(z.object({ id: z.string().min(1), createdAt: z.string().min(1) })),
      pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
    })
    .default({ nodes: [], pageInfo: { hasNextPage: false, endCursor: null } }),
});
export const digits = z.coerce.string().regex(/^\d+$/);
/** Two of them are compared as text. */
const second = z.iso.datetime({ precision: 0 });
// null: the account was deleted.
export const actorShape = z.object({ __typename: z.string(), login: z.string() }).nullable();
const contentShape = z.object({
  body: z.string(),
  author: actorShape,
  authorAssociation: z.string(),
  createdAt: second,
  lastEditedAt: second.nullable(),
  userContentEdits: z.object({
    nodes: z.array(z.object({ editedAt: second, editor: actorShape })),
  }),
  timelineItems: z.object({
    nodes: z.array(
      z.discriminatedUnion("__typename", [
        z.object({
          __typename: z.literal("LabeledEvent"),
          createdAt: second,
          label: z.object({ name: z.string() }),
        }),
        z.object({
          __typename: z.literal("RenamedTitleEvent"),
          createdAt: second,
          actor: actorShape,
        }),
      ]),
    ),
  }),
  comments: z
    .object({
      totalCount: z.int().nonnegative(),
      nodes: z.array(z.object({ fullDatabaseId: digits })),
    })
    // Without the newest one, nobody knows which comments were already there.
    .refine(({ totalCount, nodes }) => totalCount === 0 || nodes.length > 0),
});
const wholeContent = contentShape
  // Without the newest one, nobody knows who changed the text.
  .refine(
    ({ lastEditedAt, userContentEdits }) =>
      lastEditedAt === (userContentEdits.nodes[0]?.editedAt ?? null),
  );
const ticketShape = z.object({
  // `databaseId` has 32 bits in the schema, and the issues of today no longer fit.
  fullDatabaseId: digits,
  number: z.int().positive(),
  title: z.string(),
  url: z.string().min(1),
  state: z.enum(["OPEN", "CLOSED"]),
  lastEditedAt: z.string().nullable(),
  repository: z.object({ databaseId: repositoryNumber, nameWithOwner: repositoryName }),
  labels: z.object({ nodes: z.array(z.object({ name: z.string() })) }),
  subIssuesSummary: z.object({ total: z.int().nonnegative() }),
  closedByPullRequestsReferences: z.object({
    nodes: z.array(
      z.object({
        state: z.enum(["OPEN", "CLOSED", "MERGED"]),
        url: z.string().min(1),
        author: z.object({ __typename: z.string(), login: z.string() }).nullable(),
      }),
    ),
  }),
});

export type Answer = z.infer<typeof answerShape>;
type Source = {
  readonly came: Batch["sources"][number];
  /** Where the next page of its issues begins. */
  readonly next: string | null;
};

/** What came in the place of one source. `node`: the identity it was asked by. null: by the name, and the answer says it. */
export function readSource(
  { data, errors }: Answer,
  {
    alias,
    repository,
    node,
  }: Pick<SourceToRead, "repository" | "node"> & {
    readonly alias: string;
  },
  log: Log,
): Source {
  const problems = errors.filter(({ path }) => path[0] === alias);
  const { data: read, error } = sourceShape.safeParse({
    id: node,
    ...Object(data[alias]),
  });
  if (problems.length > 0 || error) {
    log({ code: "source-not-read", repository, problems, error });
    return { came: null, next: null };
  }
  const { databaseId: number, id, nameWithOwner: name, hasIssuesEnabled: hasIssues } = read;
  const { nodes, pageInfo } = read.issues;
  return {
    came: {
      repository: { number, node: id, name, hasIssues },
      issues: nodes.map((issue) => ({ node: issue.id, createdAt: issue.createdAt })),
    },
    next: pageInfo.hasNextPage ? pageInfo.endCursor : null,
  };
}

const transferred = z.object({ url: z.string().regex(/\/repos\/[^/]+\/[^/]+\/issues\/\d+$/) });
const deleted = z.object({ message: z.literal("This issue was deleted") });
/** A repository with another name also answers 301, with its number in the address. */
export const isTransferred = (status: number, body: unknown): boolean =>
  status === 301 && transferred.safeParse(body).success;
/** One without Issues also answers 410. */
export const isDeleted = (status: number, body: unknown): boolean =>
  status === 410 && deleted.safeParse(body).success;
export const isGone = (status: number, body: unknown): boolean =>
  isTransferred(status, body) || isDeleted(status, body);

/** `slug`: the account of the Factory. Its login has no `[bot]` here. */
const isOwn = (author: { __typename: string; login: string } | null, slug: string) =>
  author?.__typename === "Bot" && author.login === slug;

/** What came in the place of each ticket. */
export function readItems(
  { errors }: Answer,
  rows: readonly unknown[],
  {
    nodes,
    sentAt,
    slug,
  }: {
    readonly nodes: readonly string[];
    readonly sentAt: string;
    readonly slug: string;
  },
  log: Log,
): ReadItem[] {
  const strange: { readonly node: string; readonly error: unknown }[] = [];
  const items = rows.map((row, index): ReadItem => {
    const node = nodes[index]!;
    if (row === null) return { node, kind: "missing" };
    const problems = errors.filter(({ path }) => path[0] === "tickets" && path[1] === index);
    const { data: read, error } = ticketShape.safeParse(row);
    if (problems.length > 0 || error) {
      strange.push({ node, error: error ?? problems });
      return { node, kind: "unread" };
    }
    const { databaseId: repository, nameWithOwner } = read.repository;
    return {
      node,
      kind: "found",
      sentAt,
      issue: read.fullDatabaseId,
      number: read.number,
      repository,
      page: {
        reference: `${nameWithOwner}#${read.number}`,
        title: read.title,
        url: read.url,
        editedAt: read.lastEditedAt,
        foreignPullRequest:
          read.closedByPullRequestsReferences.nodes
            .filter(({ state, author }) => state !== "CLOSED" && !isOwn(author, slug))
            .map(({ state, url }) => ({ url, isMerged: state === "MERGED" }))
            // A merged one comes first: nobody can close it, and what the others say no longer matters.
            .toSorted(
              (one, other) =>
                Number(other.isMerged) - Number(one.isMerged) || one.url.localeCompare(other.url),
            )[0] ?? null,
      },
      isOpen: read.state === "OPEN",
      hasSubIssues: read.subIssuesSummary.total > 0,
      labels: read.labels.nodes.map(({ name }) => name),
    };
  });
  // Once for all of them: they may come so in every cycle.
  if (strange.length > 0)
    log({
      code: "tickets-not-read",
      nodes: strange.map(({ node }) => node),
      error: strange[0]!.error,
    });
  return items;
}

/** GitHub does not say the association of who changed something. */
export const personOf = (actor: z.infer<typeof actorShape>, association = "NONE"): Person => ({
  author: actor?.login ?? "ghost",
  isPerson: actor?.__typename === "User",
  association,
});

function authorshipOf(content: z.infer<typeof contentShape>): Authorship {
  const { author, authorAssociation, createdAt, userContentEdits, timelineItems } = content;
  const { nodes } = timelineItems;
  return {
    openedBy: personOf(author, authorAssociation),
    changes: [
      ...userContentEdits.nodes
        // The first text is there too, with the instant of the issue.
        .filter(({ editedAt }) => editedAt !== createdAt)
        .map(({ editor, editedAt }) => ({ ...personOf(editor), at: editedAt })),
      ...nodes
        .filter((node) => node.__typename === "RenamedTitleEvent")
        .map(({ actor, createdAt }) => ({ ...personOf(actor), at: createdAt })),
    ],
    labelings: nodes
      .filter((node) => node.__typename === "LabeledEvent")
      .map(({ label, createdAt }) => ({ label: label.name, at: createdAt })),
  };
}

/** What was written in a ticket, except the comments. null: it came in a form that nobody expects. */
export function readContent(row: unknown, node: string, log: Log) {
  const { data, error } = wholeContent.safeParse(row);
  if (error) {
    log({ code: "tickets-not-read", nodes: [node], error });
    return null;
  }
  const { totalCount: comments, nodes } = data.comments;
  // GitHub counts them up, and all of them fit in a number.
  const lastComment = Number(nodes[0]?.fullDatabaseId ?? 0);
  return { body: data.body, authorship: authorshipOf(data), comments, lastComment };
}
