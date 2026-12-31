import type { SourceToRead } from "../application/ports.ts";

/** `after`: where the page of issues begins. null: the first one. */
export type SourcePage = SourceToRead & { readonly after: string | null };

const source = `
fragment Source on Repository {
  databaseId nameWithOwner isArchived hasIssuesEnabled
}`;
const page = `
fragment Page on IssueConnection {
  nodes { id number createdAt }
  pageInfo { hasNextPage endCursor }
}`;
const ticket = `
fragment Ticket on Issue {
  id fullDatabaseId number title url state lastEditedAt
  repository { databaseId nameWithOwner }
  labels(first: 100) { nodes { name } }
  subIssuesSummary { total }
  closedByPullRequestsReferences(first: 10, includeClosedPrs: true) {
    nodes {
      state
      url
      author { __typename login }
      repository { databaseId nameWithOwner }
    }
  }
}`;

// shortcut: GitHub only keeps the 99 newest edits, and the first text. One of a stranger before 99 of the team is not seen: if that happens, refuse a full list that begins after the label.
const content = `
fragment Content on Issue {
  body
  author { __typename login }
  authorAssociation
  createdAt
  userContentEdits(first: 100) { nodes { editedAt editor { __typename login } } }
  timelineItems(last: 100, itemTypes: [LABELED_EVENT, RENAMED_TITLE_EVENT]) {
    nodes {
      __typename
      ... on LabeledEvent { createdAt label { name } }
      ... on RenamedTitleEvent { createdAt actor { __typename login } }
    }
  }
  comments(last: 1) { totalCount nodes { fullDatabaseId } }
}`;

/** The variables of one source, with their types, and its alias: `s0`. */
function partOf({ repository, node, label, after }: SourcePage, index: number) {
  const [owner, name] = repository.split("/");
  const place =
    node === null
      ? {
          variables: { [`o${index}`]: owner, [`n${index}`]: name },
          types: [`$o${index}: String!`, `$n${index}: String!`],
          field: `repository(owner: $o${index}, name: $n${index})`,
          selection: "id ...Source",
        }
      : {
          variables: { [`s${index}`]: node },
          types: [`$s${index}: ID!`],
          field: `node(id: $s${index})`,
          selection: "...Source",
        };
  if (label === null) return { ...place, text: `s${index}: ${place.field} { ${place.selection} }` };
  const issues = `issues(first: 100, states: OPEN, labels: $l${index}, after: $a${index})`;
  return {
    variables: { ...place.variables, [`l${index}`]: [label], [`a${index}`]: after },
    types: [...place.types, `$l${index}: [String!]`, `$a${index}: String`],
    text: `s${index}: ${place.field} { ${place.selection} ... on Repository { ${issues} { ...Page } } }`,
  };
}

/** One ticket, with what was written in it. */
export const issueQuery = (node: string) => ({
  query: `query Issue($tickets: [ID!]!) {
  rateLimit { cost }
  tickets: nodes(ids: $tickets) { ...Ticket ...Content }
}${ticket}${content}`,
  variables: { tickets: [node] },
});

/** An issue of a repository, by its number, with the comments that end at `before`. */
export const numberedQuery = (node: string, number: number, before: string | null) => ({
  query: `query Numbered($repository: ID!, $number: Int!, $before: String) {
  rateLimit { cost }
  source: node(id: $repository) {
    ... on Repository {
      nameWithOwner hasIssuesEnabled
      item: issueOrPullRequest(number: $number) {
        __typename
        ... on Issue {
          number title state stateReason url body
          repository { databaseId nameWithOwner }
          author { __typename login }
          authorAssociation
          comments(last: 100, before: $before) {
            totalCount
            pageInfo { hasPreviousPage startCursor }
            nodes { fullDatabaseId createdAt body author { __typename login } authorAssociation }
          }
        }
      }
    }
  }
}`,
  variables: { repository: node, number, before },
});

/** One query: an alias for each source, with the label of its own, and up to 100 tickets. */
export function batchQuery(sources: readonly SourcePage[], nodes: readonly string[]) {
  const parts = sources.map(partOf);
  const types = [
    ...(nodes.length > 0 ? ["$tickets: [ID!]!"] : []),
    ...parts.flatMap((part) => part.types),
  ];
  const fields = [
    "rateLimit { cost }",
    ...parts.map(({ text }) => text),
    ...(nodes.length > 0 ? ["tickets: nodes(ids: $tickets) { ...Ticket }"] : []),
  ];
  const fragments = [
    ...(sources.length > 0 ? [source] : []),
    ...(sources.some(({ label }) => label !== null) ? [page] : []),
    ...(nodes.length > 0 ? [ticket] : []),
  ];
  return {
    query: `query Batch${types.length > 0 ? `(${types.join(", ")})` : ""} {
  ${fields.join("\n  ")}
}${fragments.join("")}`,
    variables: Object.assign(
      nodes.length > 0 ? { tickets: nodes } : {},
      ...parts.map(({ variables }) => variables),
    ) as Record<string, unknown>,
  };
}
