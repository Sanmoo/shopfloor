import { type Clock, textOf } from "@factory/shared/clock";
import type { World } from "@factory/shared/github-fake";
import type { Batch, ReadItem, Sent, Tracker, Write } from "../../src/application/ports.ts";
import type { Authorship } from "../../src/domain/ticket/authorship.ts";
import type { Refusal } from "../../src/domain/trouble.ts";
import { reach, type Writes } from "./writes.ts";

/** `association`: what GitHub says that it is to the repository. Without it, nothing. `permission`: without it, only to read. */
export type Author = {
  readonly __typename: string;
  readonly login: string;
  readonly association?: string;
  readonly permission?: "admin" | "write" | "read" | "none";
};
type Repository = {
  readonly number: number;
  readonly node: string;
  name: string;
  /** They still lead here, while no other repository has them. */
  readonly formerNames: string[];
  hasIssues: boolean;
  /** Whether the Factory has access to it. */
  isVisible: boolean;
  isArchived: boolean;
};
export type Written = {
  readonly id: number;
  readonly createdAt: string;
  updatedAt: string;
  /** null: the account was deleted. */
  readonly author: Author | null;
  body: string;
  /** How many readings of the comments do not show it yet. */
  hiddenFor: number;
};
export type Issue = {
  /** The identity, in digits. */
  readonly id: string;
  readonly node: string;
  readonly number: number;
  readonly repository: Repository;
  readonly createdAt: string;
  title: string;
  body: string;
  /** Who opened it. null: the account was deleted. */
  author: Author | null;
  isOpen: boolean;
  stateReason: "COMPLETED" | "NOT_PLANNED" | "REOPENED" | null;
  labels: string[];
  editedAt: string | null;
  /** The changes of the body, the oldest first. */
  readonly edits: { readonly at: string; readonly by: Author | null }[];
  /** The labels that were put and the changes of the title, the oldest first. */
  readonly events: (
    | { readonly at: string; readonly label: string }
    | { readonly at: string; readonly by: Author | null }
  )[];
  subIssues: number;
  pullRequests: { state: "OPEN" | "CLOSED" | "MERGED"; author: Author | null; number?: number }[];
  fate: "here" | "transferred" | "deleted";
  /** `lost`: nothing comes in its place, although it is there. `strange`: it comes in a form that nobody expects. */
  answer: "whole" | "lost" | "strange";
  readonly comments: Written[];
};

const owner: Author = { __typename: "User", login: "owner", association: "OWNER" };
/** The account of the Factory. */
export const factory: Author = { __typename: "Bot", login: "factory" };
const appId = 1;
const pageSize = 100;
const nobodyKnows = { kind: "failed", notBefore: null } as const;
const toSecond = (instant: string) => `${instant.slice(0, 19)}Z`;
const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

/** What GitHub has. A test acts on it as who acts there. */
export type Tracked = ReturnType<typeof newWorld>;
export function newWorld() {
  const repositories: Repository[] = [];
  const issues: Issue[] = [];
  let comments = 0;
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
        isArchived: false,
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
      const createdAt = new Date(Date.UTC(2026, 11, 1) + number * 60_000).toISOString();
      const issue: Issue = {
        id,
        node: `I_${id}`,
        number,
        repository,
        createdAt,
        title: `Ticket ${number}`,
        body: `Text of ${number}`,
        author: owner,
        isOpen: true,
        stateReason: null,
        labels,
        editedAt: null,
        edits: [],
        events: labels.map((label) => ({ at: toSecond(createdAt), label })),
        subIssues: 0,
        pullRequests: [],
        fate: "here",
        answer: "whole",
        comments: [],
      };
      issues.push(issue);
      return issue;
    },
    /** Somebody puts a label. */
    label(issue: Issue, label: string, at: string) {
      issue.labels.push(label);
      issue.events.push({ at: toSecond(at), label });
    },
    /** Somebody changes the title, or else the body. */
    edit(
      issue: Issue,
      by: Author | null,
      change: { title: string } | { body: string },
      at: string,
    ) {
      Object.assign(issue, change);
      if ("body" in change) issue.editedAt = toSecond(at);
      const changes = "body" in change ? issue.edits : issue.events;
      changes.push({ at: toSecond(at), by });
    },
    /** Somebody writes a comment. */
    comment(issue: Issue, author: Author | null, body: string, at: string, hiddenFor = 0): Written {
      const createdAt = toSecond(at);
      const id = 8_200_000_000 + (comments += 1);
      const written = { id, createdAt, updatedAt: createdAt, author, body, hiddenFor };
      issue.comments.push(written);
      return written;
    },
    byName: (name: string) =>
      repositories.find((repository) => same(repository.name, name)) ??
      repositories.find(({ formerNames }) => formerNames.some((former) => same(former, name))),
  };
}

const pullRequestUrl = ({ repository }: Issue, { number = 57 }: Issue["pullRequests"][number]) =>
  `https://github.com/${repository.name}/pull/${number}`;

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

/** The ones changed since `since`, the oldest first. */
function shownComments({ comments }: Issue, since: string | null): readonly Written[] {
  const shown = comments.filter(({ hiddenFor }) => hiddenFor === 0);
  for (const comment of comments) comment.hiddenFor = Math.max(0, comment.hiddenFor - 1);
  return shown.filter(({ updatedAt }) => since === null || updatedAt >= since);
}

/** Of who wrote something. */
const permissionOf = ({ issues }: Tracked, login: string) =>
  issues
    .flatMap(({ author, edits, events, comments }) => [
      author,
      ...edits.map(({ by }) => by),
      ...events.map((event) => ("by" in event ? event.by : null)),
      ...comments.map((comment) => comment.author),
    ])
    .find((one) => one?.login === login)!.permission ?? "read";

const personOf = (author: Author | null, association = "NONE") => ({
  author: author?.login ?? "ghost",
  isPerson: author?.__typename === "User",
  association,
});

/** The newest first. It keeps so many, and the first text. */
const keptEdits = ({ edits }: Issue) => edits.slice(1 - pageSize).toReversed();

function authorshipOf(issue: Issue): Authorship {
  const { author, events } = issue;
  const shown = events.slice(-pageSize);
  const changes = [...keptEdits(issue), ...shown].flatMap((event) =>
    "by" in event ? [{ ...personOf(event.by), at: event.at }] : [],
  );
  return {
    openedBy: personOf(author, author?.association),
    changes,
    labelings: shown.filter((event) => "label" in event),
  };
}

/** Up to 100, from the newest one back. `before`: the identity of a comment. */
function pageBefore({ comments }: Issue, before: string | null, last = pageSize) {
  const older = comments.filter(({ id }) => before === null || id < Number(before));
  const page = older.slice(-last);
  return { page, start: page.length < older.length ? String(page[0]!.id) : null };
}

/** What has this number in a repository. A pull request is one that says that it closes an issue. */
function numbered({ issues }: Tracked, repository: Repository | undefined, number: number) {
  const there = issues.filter((issue) => issue.repository === repository);
  const issue = there.find((one) => one.number === number);
  if (issue) return issue;
  const isPullRequest = there.some(({ pullRequests }) =>
    pullRequests.some((pullRequest) => pullRequest.number === number),
  );
  return isPullRequest ? "pull-request" : null;
}

/** false: it does not have the label. */
function unlabel(issue: Issue, label: string): boolean {
  const before = issue.labels.length;
  issue.labels = issue.labels.filter((found) => !same(found, label));
  return issue.labels.length < before;
}

/**
 * What happens to what the Factory writes. `lost`: it is there, and the answer does not come. `vanished`: neither. `held`: a limit,
 * before the last question. The others leave nothing there.
 */
export type Fate = "answered" | "lost" | "vanished" | "refused" | "not-sent" | "limited" | "held";

/** null: a pull request, or an issue that left. */
const issueIn = (found: ReturnType<typeof numbered>): Issue | null =>
  found !== null && found !== "pull-request" && isThere(found) ? found : null;

/** What the test sees and says of the readings. */
type Asked = {
  readonly asked: { readonly at: string; readonly what: string }[];
  readonly cycles: Parameters<Tracker["cycleEnded"]>[0][];
  /** Why what asks for one of these fails. Without any, only tickets are asked for. */
  refuse: (repositories: readonly string[]) => Refusal | null;
  /** What every answer waits for, after the request was sent. */
  wait: () => Promise<void>;
  isQuotaLow: boolean | null;
  /** What reached GitHub. */
  readonly written: { readonly at: string; readonly what: string }[];
  /** Of each thing that the Factory writes, in order. Then, `answered`. */
  readonly fates: Fate[];
  /** How many readings do not show the next comments of the Factory. */
  hiddenFor: number;
  /** What happens after the last question, before anything is written. */
  beforeWriting: () => void;
};

/** One page of an issue, as an agent sees it. */
function contentOf(issue: Issue, before: string | null) {
  const { title, body, number, repository, isOpen, stateReason, author, comments } = issue;
  const { page, start } = pageBefore(issue, before);
  const reason = { COMPLETED: " (completed)", NOT_PLANNED: " (not planned)", REOPENED: "" };
  return {
    repository: repository.number,
    name: repository.name,
    number,
    title,
    state: isOpen ? "open" : `closed${stateReason ? reason[stateReason] : ""}`,
    url: `https://github.com/${repository.name}/issues/${number}`,
    body,
    opener: personOf(author, author?.association),
    comments: page.map(({ id, createdAt, body: said, author: by }) => {
      return { id, createdAt, body: said, ...personOf(by, by?.association) };
    }),
    total: comments.length,
    before: start,
  };
}

/** What the application sees of it. */
export function trackerIn(world: Tracked, clock: Clock, writes: Writes): Tracker & Asked {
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
        foreignPullRequest:
          issue.pullRequests
            .filter(({ state, author }) => state !== "CLOSED" && author !== factory)
            .map((pullRequest) => ({
              url: pullRequestUrl(issue, pullRequest),
              isMerged: pullRequest.state === "MERGED",
            }))[0] ?? null,
      },
      isOpen,
      hasSubIssues: subIssues > 0,
      labels: [...labels],
    };
  }

  const issueAt = (name: string, number: number) =>
    world.issues.find((one) => one.repository === world.byName(name) && one.number === number)!;

  /** What the write does in GitHub, and what GitHub says of it. */
  function perform(issue: Issue, write: Write): Sent {
    const what = write.kind === "comment" ? write.body.split("\n", 1)[0]! : write.kind;
    tracker.written.push({ at: now(), what });
    if (write.kind === "comment")
      world.comment(issue, factory, write.body, now(), tracker.hiddenFor);
    if (write.kind === "remove-label") unlabel(issue, write.label);
    if (write.kind === "close") issue.isOpen = false;
    return { kind: "accepted" };
  }

  /** Who gives up does not wait for the answer. */
  async function waitOr(signal: AbortSignal) {
    const gaveUp = new Promise((resolve) => signal.addEventListener("abort", resolve));
    await Promise.race([tracker.wait(), gaveUp]);
  }

  const tracker: Tracker & Asked = {
    written: [],
    fates: [],
    hiddenFor: 0,
    beforeWriting: () => {},
    asked: [],
    cycles: [],
    refuse: () => null,
    wait: async () => {},
    isQuotaLow: null,

    async readBatch({ purpose, sources, nodes }): Promise<Batch> {
      const sentAt = now();
      const names = sources.map(({ repository }) => repository);
      const what = purpose === "periodic" ? names.join() || `${nodes.length} tickets` : purpose;
      tracker.asked.push({ at: sentAt, what });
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

    async readIssue({ node }) {
      const sentAt = now();
      tracker.asked.push({ at: sentAt, what: `whole ${node}` });
      const refusal = tracker.refuse([node]);
      const item = itemOf(node, sentAt);
      const issue = world.issues.find((one) => one.node === node)!;
      const { body, comments } = issue;
      const lastComment = comments.at(-1)?.id ?? 0;
      const authorship = authorshipOf(issue);
      const content = { body, authorship, comments: comments.length, lastComment };
      await tracker.wait();
      if (refusal) return refusal;
      return item.kind === "found"
        ? { kind: "read", item, ...content }
        : { kind: "failed", notBefore: null };
    },

    async readNumbered({ node, number, before, signal }) {
      const sentAt = now();
      tracker.asked.push({ at: sentAt, what: `item ${number} before ${before}` });
      const refusal = tracker.refuse([`#${number}`]);
      const repository = world.repositories.find((one) => one.node === node)!;
      const { isVisible, hasIssues, name } = repository;
      const found = numbered(world, repository, number);
      const issue = issueIn(found);
      const content = issue && contentOf(issue, before);
      await waitOr(signal);
      if (refusal || signal.aborted) return refusal ?? nobodyKnows;
      if (!isVisible || !hasIssues) return nobodyKnows;
      if (content) return { kind: "read", sentAt, ...content };
      return found === "pull-request" ? { kind: "not-an-issue" } : { kind: "missing", name };
    },

    async readAbsence({ name, number, signal }) {
      tracker.asked.push({ at: now(), what: `absence of ${number}` });
      const refusal = tracker.refuse([`absence of ${number}`]);
      await waitOr(signal);
      if (refusal || signal.aborted) return refusal ?? nobodyKnows;
      const issue = numbered(world, world.byName(name), number) as Issue | null;
      return { kind: issue?.fate === "transferred" ? "outside-source" : "not-found" };
    },

    async readMissing({ name, number }) {
      const sentAt = now();
      tracker.asked.push({ at: sentAt, what: `${name}#${number}` });
      const refusal = tracker.refuse([`${name}#${number}`]);
      if (refusal) return refusal;
      const issue = issueAt(name, number);
      const { fate, repository } = issue;
      const isGone = fate === "transferred" || (fate === "deleted" && repository.hasIssues);
      return isGone && same(repository.name, name) ? { kind: "gone", sentAt } : nobodyKnows;
    },

    async readComments({ name, number, from, page }) {
      const what = page === undefined ? `from ${from}` : `page ${page}`;
      tracker.asked.push({ at: now(), what: `comments ${what}` });
      const issue = issueAt(name, number);
      const refusal =
        tracker.refuse(["comments"]) ?? (movedTo(issue, name) === null ? null : nobodyKnows);
      const all = refusal ? [] : shownComments(issue, from);
      const shown = all.slice(pageSize * ((page ?? 1) - 1));
      await tracker.wait();
      if (refusal) return refusal;
      const comments = shown
        .slice(0, pageSize)
        .map(({ id, createdAt, updatedAt, author, body }) => ({
          id,
          createdAt,
          updatedAt,
          body,
          ...personOf(author, author?.association),
          isOwn: author === factory,
        }));
      return { kind: "read", comments, hasMore: shown.length > pageSize };
    },

    async readAccess({ name, login, signal }) {
      tracker.asked.push({ at: now(), what: `access ${login}` });
      const refusal = tracker.refuse([`access ${login}`]);
      const isThere = same(world.byName(name)!.name, name);
      const permission = permissionOf(world, login);
      await waitOr(signal);
      if (refusal || !isThere || signal.aborted) return refusal ?? nobodyKnows;
      return { kind: "read", mayWrite: permission === "admin" || permission === "write" };
    },

    async send({ name, number, write, confirm }) {
      const fate = tracker.fates.shift() ?? "answered";
      const limited = { kind: "limited", until: textOf(clock.now().add({ minutes: 20 })) } as const;
      if (fate === "held") return limited;
      if (!(await confirm())) return { kind: "withheld" };
      reach(writes);
      tracker.beforeWriting();
      if (fate === "refused") return { kind: "refused", message: "Resource not accessible" };
      if (fate === "not-sent") return nobodyKnows;
      if (fate === "limited") return limited;
      const issue = issueAt(name, number);
      if (movedTo(issue, name) !== null) return nobodyKnows;
      const answer = fate === "vanished" ? null : perform(issue, write);
      // What was asked for is one more point where the process may fall.
      writes.done += 1;
      reach(writes);
      return fate === "answered" ? answer! : { kind: "uncertain" };
    },

    cycleEnded: (cycle) => void tracker.cycles.push(cycle),
  };
  return tracker;
}

type Request = {
  readonly method: string;
  readonly url: URL;
  readonly body: Readonly<Record<string, string>>;
  readonly rest: string;
};

/** As it answers over HTTP. */
export function worldOf(world: Tracked, clock: Clock): World {
  const repositoryOf = (repository: Repository | undefined) =>
    repository?.isVisible
      ? {
          __typename: "Repository",
          id: repository.node,
          databaseId: repository.number,
          nameWithOwner: repository.name,
          isArchived: repository.isArchived,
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
          issueOrPullRequest({ number }: { number: number }) {
            const found = numbered(world, repository, number);
            if (found === "pull-request") return { __typename: "PullRequest" };
            const issue = issueIn(found);
            return issue && ticketOf(issue);
          },
        }
      : null;

  const writerOf = (author: Author | null) => ({
    author,
    authorAssociation: author?.association ?? "NONE",
  });

  const ticketOf = (issue: Issue) => {
    const { node, id, number, title, body, isOpen, labels, editedAt, subIssues, repository } =
      issue;
    const createdAt = toSecond(issue.createdAt);
    return {
      __typename: "Issue",
      id: node,
      fullDatabaseId: issue.answer === "strange" ? "nobody knows" : id,
      number,
      title,
      body,
      url: `https://github.com/${repository.name}/issues/${number}`,
      state: isOpen ? "OPEN" : "CLOSED",
      createdAt,
      userContentEdits: {
        nodes: [...keptEdits(issue), { at: createdAt, by: issue.author }]
          .map(({ at, by }) => ({ editedAt: at, editor: by }))
          // One that nobody changed has no history.
          .slice(0, issue.edits.length > 0 ? pageSize : 0),
      },
      lastEditedAt: editedAt,
      timelineItems: ({ last }: { last: number }) => ({
        nodes: issue.events.slice(-last).map((event) => ({
          createdAt: event.at,
          ...("by" in event
            ? { __typename: "RenamedTitleEvent", actor: event.by }
            : { __typename: "LabeledEvent", label: { name: event.label } }),
        })),
      }),
      repository: repositoryOf(repository),
      labels: { nodes: labels.map((name) => ({ name })) },
      subIssuesSummary: { total: subIssues },
      stateReason: issue.stateReason,
      ...writerOf(issue.author),
      comments({ last, before = null }: { last: number; before?: string | null }) {
        const { page, start } = pageBefore(issue, before, last);
        return {
          totalCount: issue.comments.length,
          pageInfo: { hasPreviousPage: start !== null, startCursor: start },
          nodes: page.map((comment) => ({
            fullDatabaseId: comment.id,
            createdAt: comment.createdAt,
            body: comment.body,
            ...writerOf(comment.author),
          })),
        };
      },
      closedByPullRequestsReferences: {
        nodes: issue.pullRequests.map((pullRequest) => ({
          ...pullRequest,
          url: pullRequestUrl(issue, pullRequest),
          repository: repositoryOf(repository),
        })),
      },
    };
  };

  const authorOf = (author: Author | null) =>
    author && {
      login: author.__typename === "Bot" ? `${author.login}[bot]` : author.login,
      type: author.__typename,
    };

  function commentsOf(issue: Issue, { pathname, searchParams }: URL) {
    const shown = shownComments(issue, searchParams.get("since"));
    const size = Number(searchParams.get("per_page") ?? 30);
    const page = Number(searchParams.get("page") ?? 1);
    searchParams.set("page", String(page + 1));
    const body = shown.slice((page - 1) * size, page * size).map((comment) => ({
      id: comment.id,
      created_at: comment.createdAt,
      updated_at: comment.updatedAt,
      user: authorOf(comment.author),
      performed_via_github_app: comment.author === factory ? { id: appId } : null,
      author_association: comment.author?.association ?? "NONE",
      body: comment.body,
    }));
    const next = shown.length > page * size ? { next: `${pathname}?${searchParams}` } : {};
    return { status: 200, body, ...next };
  }

  /** `rest`: what comes in the address after the issue. */
  function answerOf(issue: Issue, { method, url, body, rest }: Request) {
    switch (`${method} ${rest.split("/")[1] ?? ""}`) {
      case "GET ":
        return { status: 200, body: { id: Number(issue.id), number: issue.number } };
      case "GET comments":
        return commentsOf(issue, url);
      case "POST comments": {
        const { id } = world.comment(issue, factory, body["body"]!, textOf(clock.now()));
        return { status: 201, body: { id } };
      }
      case "DELETE labels":
        return unlabel(issue, decodeURIComponent(rest.slice("/labels/".length)))
          ? { status: 200, body: issue.labels.map((name) => ({ name })) }
          : { status: 404, body: { message: "Label does not exist", status: "404" } };
      case "PATCH ":
        issue.isOpen = body["state"] !== "closed";
        return { status: 200, body: { id: Number(issue.id), state: body["state"] } };
      default:
        throw new Error(`nobody asks for ${method} ${url.pathname}`);
    }
  }

  /** Why nobody reads or writes there. */
  function refusalOf(issue: Issue | undefined, name: string, method: string) {
    if (!issue?.repository.isVisible)
      return { status: 404, body: { message: "Not Found", status: "404" } };
    const url = movedTo(issue, name);
    if (url) return { status: 301, body: { message: "Moved Permanently", url } };
    const { fate, repository } = issue;
    if (!repository.hasIssues)
      return { status: 410, body: { message: "Issues are disabled for this repo" } };
    if (fate === "deleted") return { status: 410, body: { message: "This issue was deleted" } };
    if (method !== "GET" && repository.isArchived)
      return { status: 403, body: { message: "Repository was archived so is read-only." } };
    return null;
  }

  return {
    rest({ method, path, body }) {
      const url = new URL(path, "https://api.github.com");
      const [, login] = /^\/repos\/acme\/\w+\/collaborators\/(\w+)\/permission$/.exec(path) ?? [];
      if (login) return { status: 200, body: { permission: permissionOf(world, login) } };
      const [, owner, name, number, rest = ""] =
        /^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)(\/.*)?$/.exec(url.pathname) ?? [];
      if (!owner) throw new Error(`nobody asks for ${method} ${path}`);
      const repository = world.byName(`${owner}/${name}`);
      const issue = world.issues.find(
        (one) => one.repository === repository && one.number === Number(number),
      );
      const asked = { method, url, body: Object(body) as Request["body"], rest };
      return refusalOf(issue, `${owner}/${name}`, method) ?? answerOf(issue!, asked);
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
