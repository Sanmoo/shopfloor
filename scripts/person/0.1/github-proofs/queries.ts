export interface Query {
  readonly query: string;
  readonly variables: Readonly<Record<string, unknown>>;
}

/** One alias for each identity: `p0`, `p1`. */
const aliased = (prefix: string, ids: readonly string[]): Readonly<Record<string, string>> =>
  Object.fromEntries(ids.map((id, index) => [`${prefix}${index}`, id]));

/** What Engineering reads in each cycle. */
export function pullRequestsBatch(pullRequests: readonly string[]): Query {
  const variables = aliased("p", pullRequests);
  const names = Object.keys(variables);
  const query = `query Batch(${names.map((name) => `$${name}: ID!`).join(", ")}) {
  rateLimit { cost }
${names
  .map(
    (name) => `  ${name}: node(id: $${name}) { ... on PullRequest {
    id number url state mergedAt mergeCommit { oid }
    baseRefName
    repository { databaseId nameWithOwner }
  } }`,
  )
  .join("\n")}
}`;
  return { query, variables };
}

const source = `
fragment Source on Repository {
  databaseId nameWithOwner isArchived hasIssuesEnabled
  issues(first: 100, states: OPEN, labels: $labels) {
    nodes { id number createdAt }
    pageInfo { hasNextPage endCursor }
  }
}`;

const ticket = `
fragment Ticket on Issue {
  id databaseId number title url state lastEditedAt
  repository { databaseId nameWithOwner }
  labels(first: 100) { nodes { name } }
  subIssuesSummary { total }
  closedByPullRequestsReferences(first: 10, includeClosedPrs: true) {
    nodes {
      state
      author { __typename login }
      repository { databaseId nameWithOwner }
    }
  }
}`;

/** What Steering reads in each cycle: up to 100 Tickets and, in the first call, the sources. */
export function ticketsBatch(
  tickets: readonly string[],
  sources: readonly string[],
  label: string,
): Query {
  const aliases = aliased("s", sources);
  const names = Object.keys(aliases);
  const hasSources = names.length > 0;
  const declared = [
    "$tickets: [ID!]!",
    ...(hasSources ? ["$labels: [String!]"] : []),
    ...names.map((name) => `$${name}: ID!`),
  ];
  const query = `query Batch(${declared.join(", ")}) {
  rateLimit { cost }
${names.map((name) => `  ${name}: node(id: $${name}) { ...Source }\n`).join("")}  tickets: nodes(ids: $tickets) { ...Ticket }
}${hasSources ? source : ""}${ticket}`;
  return { query, variables: { tickets, ...(hasSources && { labels: [label] }), ...aliases } };
}
