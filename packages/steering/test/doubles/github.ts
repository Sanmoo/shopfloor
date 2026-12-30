import { type Clock, textOf } from "@factory/shared/clock";
import type { World } from "@factory/shared/github-fake";
import type { Batch, ReadItem, Tracker } from "../../src/application/ports.ts";
import type { Refusal } from "../../src/domain/trouble.ts";

type Author = { readonly __typename: string; readonly login: string };
type Repository = {
  readonly number: number;
  readonly node: string;
  name: string;
  /** They still lead here, while no other repository has them. */
  readonly formerNames: string[];
  hasIssues: boolean;
  /** Whether the Factory has access to it. */
  isVisible: boolean;
};
export type Issue = {
  /** The identity, in digits. */
  readonly id: string;
  readonly node: string;
  readonly number: number;
  readonly repository: Repository;
  readonly createdAt: string;
  title: string;
  isOpen: boolean;
  labels: string[];
  editedAt: string | null;
  subIssues: number;
  pullRequests: { state: "OPEN" | "CLOSED" | "MERGED"; author: Author | null }[];
  fate: "here" | "transferred" | "deleted";
  /** `lost`: nothing comes in its place, although it is there. `strange`: it comes in a form that nobody expects. */
  answer: "whole" | "lost" | "strange";
};

/** The account of the Factory. */
export const factory: Author = { __typename: "Bot", login: "factory" };
const pageSize = 100;
const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

/** What GitHub has. A test acts on it as who acts there. */
export type Tracked = ReturnType<typeof newWorld>;
export function newWorld() {
  const repositories: Repository[] = [];
  const issues: Issue[] = [];
  return {
    repositories,
    issues,
    /** The team creates a repository. */
    create(name: string, number: number): Repository {
      const repository = {
        number,
        node: `R_${number}`,
        name,
        formerNames: [],
        hasIssues: true,
        isVisible: true,
      };
      repositories.push(repository);
      return repository;
    },
    rename(repository: Repository, name: string) {
      repository.formerNames.push(repository.name);
      repository.name = name;
    },
    /** Somebody opens an issue, with these labels. */
    open(repository: Repository, number: number, ...labels: string[]): Issue {
      const id = String(7_370_000_000 + issues.length);
      const issue: Issue = {
        id,
        node: `I_${id}`,
        number,
        repository,
        createdAt: new Date(Date.UTC(2026, 11, 1) + number * 60_000).toISOString(),
        title: `Ticket ${number}`,
        isOpen: true,
        labels,
        editedAt: null,
        subIssues: 0,
        pullRequests: [],
        fate: "here",
        answer: "whole",
      };
      issues.push(issue);
      return issue;
    },
    byName: (name: string) =>
      repositories.find((repository) => same(repository.name, name)) ??
      repositories.find(({ formerNames }) => formerNames.some((former) => same(former, name))),
  };
}

const isThere = ({ repository, fate, answer }: Issue) =>
  repository.isVisible && repository.hasIssues && fate === "here" && answer !== "lost";

const labeled = ({ issues }: Tracked, repository: Repository, label: string) =>
  issues.filter(
    (issue) =>
      issue.repository === repository &&
      isThere(issue) &&
      issue.isOpen &&
      issue.labels.some((found) => same(found, label)),
  );

/** Where GitHub sends who asks for the issue in the repository `name`, or null if it is there. */
function movedTo({ repository, number, fate }: Issue, name: string): string | null {
  const api = "https://api.github.com";
  if (!same(repository.name, name))
    return `${api}/repositories/${repository.number}/issues/${number}`;
  return fate === "transferred" ? `${api}/repos/acme/elsewhere/issues/1` : null;
}

/** What the test sees and says of the readings. */
type Asked = {
  readonly asked: { readonly at: string; readonly what: string }[];
  readonly cycles: Parameters<Tracker["cycleEnded"]>[0][];
  /** Why what asks for one of these fails. Without any, only tickets are asked for. */
  refuse: (repositories: readonly string[]) => Refusal | null;
  /** What every answer waits for, after the request was sent. */
  wait: () => Promise<void>;
  isQuotaLow: boolean | null;
};

/** What the application sees of it. */
export function trackerIn(world: Tracked, clock: Clock): Tracker & Asked {
  const now = () => textOf(clock.now());

  function itemOf(node: string, sentAt: string): ReadItem {
    const issue = world.issues.find((one) => one.node === node)!;
    if (!isThere(issue)) return { node, kind: "missing" };
    if (issue.answer === "strange") return { node, kind: "unread" };
    const { id, number, repository, title, isOpen, labels, editedAt, subIssues } = issue;
    const reference = `${repository.name}#${number}`;
    return {
      node,
      kind: "found",
      sentAt,
      issue: id,
      number,
      repository: repository.number,
      page: {
        reference,
        title,
        url: `https://github.com/${reference}`,
        editedAt,
        hasForeignPullRequest: issue.pullRequests.some(
          ({ state, author }) => state !== "CLOSED" && author !== factory,
        ),
      },
      isOpen,
      hasSubIssues: subIssues > 0,
      labels: [...labels],
    };
  }

  const tracker: Tracker & Asked = {
    asked: [],
    cycles: [],
    refuse: () => null,
    wait: async () => {},
    isQuotaLow: null,

    async readBatch({ sources, nodes }): Promise<Batch> {
      const sentAt = now();
      const names = sources.map(({ repository }) => repository);
      tracker.asked.push({ at: sentAt, what: names.join() || `${nodes.length} tickets` });
      const refusal = tracker.refuse(names);
      const { isQuotaLow } = tracker;
      const items = nodes.map((node) => itemOf(node, sentAt));
      const came = sources.map(({ repository: name, node, label }) => {
        const repository =
          node === null
            ? world.byName(name)
            : world.repositories.find((candidate) => candidate.node === node);
        if (!repository?.isVisible) return null;
        const { number, hasIssues } = repository;
        return {
          repository: { number, node: repository.node, name: repository.name, hasIssues },
          issues: label === null ? [] : labeled(world, repository, label),
        };
      });
      await tracker.wait();
      if (refusal)
        return { refusal, sources: sources.map(() => null), items: [], isQuotaLow: null };
      return { refusal, sources: came, items, isQuotaLow };
    },

    async readMissing({ name, number }) {
      const sentAt = now();
      tracker.asked.push({ at: sentAt, what: `${name}#${number}` });
      const refusal = tracker.refuse([`${name}#${number}`]);
      if (refusal) return refusal;
      const repository = world.byName(name)!;
      const { fate } = world.issues.find(
        (one) => one.repository === repository && one.number === number,
      )!;
      const isGone = fate === "transferred" || (fate === "deleted" && repository.hasIssues);
      return isGone && same(repository.name, name)
        ? { kind: "gone", sentAt }
        : { kind: "failed", notBefore: null };
    },

    cycleEnded: (cycle) => void tracker.cycles.push(cycle),
  };
  return tracker;
}

/** As it answers over HTTP. */
export function worldOf(world: Tracked): World {
  const repositoryOf = (repository: Repository | undefined) =>
    repository?.isVisible
      ? {
          __typename: "Repository",
          id: repository.node,
          databaseId: repository.number,
          nameWithOwner: repository.name,
          isArchived: false,
          hasIssuesEnabled: repository.hasIssues,
          issues({ labels, after }: { labels: string[]; after?: string | null }) {
            const all = labels.flatMap((label) => labeled(world, repository, label));
            const start = Number(after ?? 0);
            const end = start + pageSize;
            return {
              nodes: all
                .slice(start, end)
                .map(({ node: id, number, createdAt }) => ({ id, number, createdAt })),
              pageInfo: { hasNextPage: end < all.length, endCursor: String(end) },
            };
          },
        }
      : null;

  const ticketOf = (issue: Issue) => {
    const { node, id, number, title, isOpen, labels, editedAt, subIssues, repository } = issue;
    return {
      __typename: "Issue",
      id: node,
      fullDatabaseId: issue.answer === "strange" ? "nobody knows" : id,
      number,
      title,
      url: `https://github.com/${repository.name}/issues/${number}`,
      state: isOpen ? "OPEN" : "CLOSED",
      lastEditedAt: editedAt,
      repository: repositoryOf(repository),
      labels: { nodes: labels.map((name) => ({ name })) },
      subIssuesSummary: { total: subIssues },
      closedByPullRequestsReferences: {
        nodes: issue.pullRequests.map((pullRequest) => ({
          ...pullRequest,
          repository: repositoryOf(repository),
        })),
      },
    };
  };

  return {
    rest({ method, path }) {
      const [, owner, name, number] = /^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)$/.exec(path) ?? [];
      if (method !== "GET" || !owner) throw new Error(`nobody asks for ${method} ${path}`);
      const repository = world.byName(`${owner}/${name}`);
      const issue = world.issues.find(
        (one) => one.repository === repository && one.number === Number(number),
      );
      if (!issue || !repository?.isVisible)
        return { status: 404, body: { message: "Not Found", status: "404" } };
      const url = movedTo(issue, `${owner}/${name}`);
      if (url) return { status: 301, body: { message: "Moved Permanently", url } };
      if (!repository.hasIssues)
        return { status: 410, body: { message: "Issues are disabled for this repo" } };
      if (issue.fate === "deleted")
        return { status: 410, body: { message: "This issue was deleted" } };
      return { status: 200, body: { id: Number(issue.id), number: issue.number } };
    },
    graphql: {
      query: {
        repository: ({ owner, name }: { owner: string; name: string }) =>
          repositoryOf(world.byName(`${owner}/${name}`)),
        node: ({ id }: { id: string }) =>
          repositoryOf(world.repositories.find(({ node }) => node === id)),
        nodes: ({ ids }: { ids: string[] }) =>
          ids.map((id) => {
            const issue = world.issues.find(({ node }) => node === id);
            return issue && isThere(issue) ? ticketOf(issue) : null;
          }),
      },
      mutation: {},
    },
  };
}
