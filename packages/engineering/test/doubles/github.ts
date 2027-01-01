import type { World } from "@factory/shared/github-fake";
import type { CodeHost, PullRequestReadings, Targets } from "../../src/application/ports.ts";
import { ownAmong } from "../../src/domain/posted-comment.ts";
import type { PullRequest } from "../../src/domain/pull-request.ts";
import { reach, type Writes } from "./writes.ts";

type Account = { readonly __typename: string; readonly login: string };
/** The account of the Factory, as `github-fake` names it. */
export const factory: Account = { __typename: "Bot", login: "factory" };

/** `number`: larger than an `Int` of GraphQL, as on GitHub. */
export type CommentState = {
  readonly number: number;
  readonly author: Account | null;
  body: string;
};
export type PullRequestState = {
  readonly number: number;
  readonly node: string;
  readonly head: string;
  readonly title: string;
  readonly isDraft: boolean;
  /** null: the account was deleted. */
  readonly author: Account | null;
  readonly isFromFork: boolean;
  base: string;
  body: string;
  state: PullRequest["state"];
  /** What GitHub says that brought it. null, or without it: GitHub does not say. */
  mergeCommit?: string | null;
  /** From the oldest to the newest. A person deletes one by taking it out. */
  readonly comments: CommentState[];
  /** It takes no more comments. */
  isLocked?: boolean;
};
type RepositoryState = {
  number: number;
  node: string;
  name: string;
  /** The tip of each one. */
  branches: Record<string, string>;
  isArchived?: boolean;
  /** null: a public one where the App is not installed. */
  hasApp?: "public" | null;
  readonly pullRequests: PullRequestState[];
};
/**
 * What happens to what the Factory sends. `lost`: it is there, and the answer does not come. `vanished`: neither. The others leave
 * nothing there. `limited`: before the last question. `closed`: the same, after it.
 */
export type Fate = "answered" | "lost" | "vanished" | "refused" | "not-sent" | "limited" | "closed";
/** What GitHub has. A test acts on it as who acts there: it renames a repository, moves or deletes a branch, closes a pull request. */
export type GitHubState = {
  repositories: RepositoryState[];
  /** Nothing can be read now. */
  isDown: boolean;
  /** Of each thing that the Factory sends, in order. Then, `answered`. */
  readonly fates: Fate[];
  /** The commit of each branch that left for GitHub, in order, whatever came of it. */
  readonly sent?: string[];
  /** What each pull request that left for GitHub has. The same. */
  readonly opened?: Asked[];
  /** The body of each comment that left for GitHub. The same. */
  readonly commented?: string[];
  /** What GitHub keeps of a comment. Without it, all, as it came. */
  keeps?: (body: string) => string;
  /** A reading of the comments of a pull request does not show what is there. */
  areCommentsLate?: boolean;
  /** No reading of a comment leaves. */
  isLimited?: boolean;
  /** What happens while the comment is read. */
  whileReading?: (() => unknown) | undefined;
  /** What a reading shows, while GitHub does not show what happened since. */
  stale?: Pick<RepositoryState, "branches" | "pullRequests"> | undefined;
  /** The pull requests of each reading of many of them, in order, by the node. */
  readonly asked?: (readonly string[])[];
  /** Of the pull requests that come by halves in such a reading, by the node. */
  readonly halves?: Set<string>;
  /** Of the ones that make fail each reading that asks for them. The same. */
  readonly breaking?: Set<string>;
  /** A reading of more than these fails. */
  most?: number | undefined;
  /** The limit of use is over, until this instant. */
  limitedUntil?: string | undefined;
  /** What happens after GitHub answers such a reading, and before the answer arrives. */
  onTheWay?: (() => unknown) | undefined;
  /** Why GitHub does not take the next branch, when it leaves. */
  refusal?: Awaited<ReturnType<CodeHost["push"]>> | undefined;
  /** What happens in the world while the next sending is prepared, before its last question. */
  meanwhile?: ((signal: AbortSignal) => void | Promise<void>) | undefined;
};

export const byName = ({ repositories }: GitHubState, name: string) =>
  repositories.find((repository) => repository.name.toLowerCase() === name.toLowerCase());
const byNode = ({ repositories }: GitHubState, node: string) =>
  repositories.find((repository) => repository.node === node);

/** Somebody creates it, whatever GitHub would say. */
export function addPullRequest(
  { number, pullRequests }: RepositoryState,
  given: Pick<PullRequestState, "head"> & Partial<PullRequestState>,
): PullRequestState {
  const next = pullRequests.length + 1;
  const created: PullRequestState = {
    number: next,
    node: `PR_${number}_${next}`,
    title: "Title",
    isDraft: false,
    author: { __typename: "User", login: "ana" },
    isFromFork: false,
    base: "main",
    body: "",
    state: "open",
    comments: [],
    ...given,
  };
  pullRequests.push(created);
  return created;
}
let comments = 8_200_613_102;
/** Somebody writes it, also when GitHub would not let. */
export function addComment(
  { comments: all }: PullRequestState,
  body: string,
  author: Account | null = { __typename: "User", login: "ana" },
): CommentState {
  const created = { number: (comments += 1), author, body };
  all.push(created);
  return created;
}
const nodeOf = ({ number }: CommentState) => `IC_${number}`;
const writtenOf = (comment: CommentState) => ({
  node: nodeOf(comment),
  number: String(comment.number),
  body: comment.body,
});
const allIn = (state: GitHubState) =>
  state.repositories.flatMap((repository) =>
    repository.pullRequests.flatMap((pullRequest) =>
      pullRequest.comments.map((comment) => ({ repository, pullRequest, comment })),
    ),
  );

const urlOf = ({ name }: RepositoryState, { number }: PullRequestState) =>
  `https://github.com/${name}/pull/${number}`;

/** A reference that does not let this branch exist. */
function inTheWayOf(
  { branches }: Pick<RepositoryState, "branches">,
  branch: string,
): string | null {
  const found = Object.keys(branches).find(
    (other) => branch.startsWith(`${other}/`) || other.startsWith(`${branch}/`),
  );
  return found === undefined ? null : `refs/heads/${found}`;
}

type Asked = Pick<PullRequestState, "title" | "body" | "head" | "base" | "isDraft">;
/** What GitHub says, in its words, when it does not create a pull request. */
function errorOf({ name, branches, pullRequests }: RepositoryState, { head, base }: Asked) {
  for (const [field, branch] of Object.entries({ head, base }))
    if (!(branch in branches)) return { resource: "PullRequest", field, code: "invalid" };
  const isThere = pullRequests.some(
    (one) => one.head === head && one.base === base && one.state === "open" && !one.isFromFork,
  );
  const owner = name.split("/")[0];
  const message = isThere
    ? `A pull request already exists for ${owner}:${head}.`
    : `No commits between ${base} and ${head}`;
  return isThere || branches[head] === branches[base]
    ? { resource: "PullRequest", code: "custom", message }
    : null;
}

/** As the application sees the target. */
export function targetsIn(state: GitHubState): Targets {
  return {
    async find({ repository, node, branch }) {
      if (state.isDown) return { kind: "inconclusive" };
      const found = node === null ? byName(state, repository) : byNode(state, node);
      if (found === undefined) return { kind: "no-access" };
      const { number, name, branches } = found;
      if (!(branch in branches)) return { kind: "target-missing" };
      return { kind: "found", repository: { number, node: found.node, name } };
    },
  };
}

/** As the application sees what a publication reads and sends. `graph`: what comes before each commit. */
export function codeHostIn(
  state: GitHubState,
  graph: ReadonlyMap<string, { readonly parents: readonly string[] }>,
  writes: Writes,
): CodeHost {
  const historyOf = (commit: string): string[] => [
    commit,
    ...graph.get(commit)!.parents.flatMap(historyOf),
  ];
  /** `perform` does it, and answers it. What was asked for is one more point where the process may fall. */
  async function send<Answer, Problem = never>(
    confirm: () => Promise<boolean>,
    perform: () => Answer,
    problem?: Problem,
  ) {
    reach(writes);
    const fate = state.fates.shift() ?? "answered";
    if (fate === "limited") return { kind: "limited" } as const;
    if (state.isDown) return { kind: "not-sent" } as const;
    if (problem) return problem;
    if (!(await confirm())) return { kind: "withheld" } as const;
    reach(writes);
    const late = { "not-sent": "not-sent", closed: "limited" } as const;
    if (fate in late) return { kind: late[fate as keyof typeof late] };
    if (fate === "refused") return { kind: "refused", message: "the words of GitHub" } as const;
    const answer = fate === "vanished" ? null : perform();
    writes.done += 1;
    reach(writes);
    return fate === "answered" ? answer! : ({ kind: "uncertain" } as const);
  }
  return {
    async read({ repository, branch, signal }) {
      reach(writes);
      if (state.isDown || signal.aborted) return { kind: "inconclusive" };
      const found = byNode(state, repository.node);
      if (found === undefined) return { kind: "no-access" };
      const shown = state.stale ?? found;
      return {
        kind: "read",
        name: found.name,
        tip: shown.branches[branch] ?? null,
        inTheWay: inTheWayOf(shown, branch),
        pullRequests: shown.pullRequests
          .filter(({ head }) => head === branch)
          .map((one) => ({
            number: one.number,
            node: one.node,
            url: urlOf(found, one),
            state: one.state,
            base: one.base,
            firstLine: one.body.split("\n", 1)[0]!,
            isByFactory: one.author === factory,
            isFromFork: one.isFromFork,
          })),
      };
    },

    async push({ repository: { number, name }, branch, commit, expected, confirm, signal }) {
      await state.meanwhile?.(signal);
      if (!historyOf(commit).includes(expected ?? commit))
        throw new Error(`${commit} does not come after ${expected}, in ${branch}`);
      // All that keeps a branch from leaving comes before the last question.
      if (state.fates[0] === "not-sent") {
        state.fates.shift();
        return { kind: "not-sent" };
      }
      const found = byName(state, name);
      const problem = { kind: found ? "other-repository" : "not-sent" } as const;
      const perform = () => {
        const { branches } = found!;
        if (state.refusal) return state.refusal;
        if (branches[branch] === commit) return { kind: "confirmed" } as const;
        if ((branches[branch] ?? null) !== expected) return { kind: "moved" } as const;
        const reference = inTheWayOf(found!, branch);
        if (reference !== null) return { kind: "name-taken", reference } as const;
        branches[branch] = commit;
        return { kind: "confirmed" } as const;
      };
      const leave = async () => {
        const mayLeave = await confirm();
        if (mayLeave) state.sent?.push(commit);
        return mayLeave;
      };
      return await send(leave, perform, found?.number === number ? undefined : problem);
    },

    async createPullRequest({ repository: { name }, branch, base, title, body, ...rest }) {
      await state.meanwhile?.(rest.signal);
      const asked = { title, body, head: branch, base, isDraft: rest.isDraft };
      const leave = async () => {
        const mayLeave = await rest.confirm();
        if (mayLeave) state.opened?.push(asked);
        return mayLeave;
      };
      return await send(leave, () => {
        const found = byName(state, name);
        if (found === undefined) return { kind: "refused", message: "Not Found" } as const;
        const error = errorOf(found, asked);
        if (error?.message?.startsWith("A pull request already exists"))
          return { kind: "already-exists" } as const;
        if (error) return { kind: "refused", message: "the words of GitHub" } as const;
        const one = addPullRequest(found, { ...asked, author: factory });
        const pullRequest = { number: one.number, node: one.node, url: urlOf(found, one) };
        return { kind: "created", pullRequest } as const;
      });
    },

    async readComment({ repository, unit, pullRequest: node, comment, signal }) {
      reach(writes);
      await state.whileReading?.();
      if (state.isLimited) return { kind: "limited" };
      if (state.isDown || signal.aborted) return { kind: "inconclusive" };
      const found = byNode(state, repository.node);
      const one = found?.pullRequests.find((each) => each.node === node);
      if (!found || !one) return { kind: "no-access" };
      const { name } = found;
      const linked = one.comments.find((each) => nodeOf(each) === comment);
      if (linked) return { kind: "read", name, linked: writtenOf(linked), others: [] };
      const posted = (state.areCommentsLate ? [] : one.comments).map((each) => ({
        ...writtenOf(each),
        isByFactory: each.author === factory,
      }));
      return { kind: "read", name, linked: null, others: ownAmong(posted, unit) };
    },

    async writeComment({ repository: { name }, pullRequest, comment, body, confirm, signal }) {
      await state.meanwhile?.(signal);
      const leave = async () => {
        const mayLeave = await confirm();
        if (mayLeave) state.commented?.push(body);
        return mayLeave;
      };
      return await send(leave, () => {
        const one = byName(state, name)?.pullRequests.find(({ number }) => number === pullRequest);
        if (!one || one.isLocked)
          return { kind: "refused", message: "the words of GitHub" } as const;
        const text = state.keeps?.(body) ?? body;
        if (comment === null)
          return { kind: "written", written: writtenOf(addComment(one, text, factory)) } as const;
        const known = one.comments.find(({ number }) => String(number) === comment);
        if (!known) return { kind: "not-sent" } as const;
        known.body = text;
        return { kind: "written", written: writtenOf(known) } as const;
      });
    },
  };
}

/** As the application sees the pull requests that it follows. */
export function readingsIn(
  state: GitHubState,
  now: () => string,
  writes: Writes,
): Omit<PullRequestReadings, "cycleEnded"> {
  return {
    async read(nodes, signal) {
      reach(writes);
      state.asked!.push(nodes);
      if (signal.aborted) return { kind: "not-done", notBefore: null };
      if (state.limitedUntil !== undefined && now() < state.limitedUntil)
        return { kind: "limited", until: state.limitedUntil };
      const isTooMuch = nodes.length > (state.most ?? nodes.length);
      const isBroken = state.isDown || isTooMuch || nodes.some((node) => state.breaking!.has(node));
      const sentAt = now();
      const found = state.repositories.flatMap((repository) =>
        (state.stale ?? repository).pullRequests
          .filter(({ node }) => nodes.includes(node) && !state.halves!.has(node))
          .map((one) => {
            const { node, state: now_, mergeCommit: commit, base: branch } = one;
            const isLanded = now_ === "merged" && commit;
            const landing = isLanded ? { commit, branch, repository: repository.name } : null;
            return [node, { sentAt, url: urlOf(repository, one), state: now_, landing }] as const;
          }),
      );
      await state.onTheWay?.();
      return isBroken
        ? { kind: "failed", notBefore: null }
        : { kind: "read", found: new Map(found) };
    },
  };
}

/** As it answers over HTTP. Of the fates, it only knows `refused`: the others are troubles of `github-fake`. */
export function worldOf(state: GitHubState): World {
  const refIn = ({ branches }: Pick<RepositoryState, "branches">, name: string) =>
    name in branches
      ? {
          id: `ref of ${name}`,
          prefix: "refs/heads/",
          name,
          target: { __typename: "Commit", oid: branches[name] },
        }
      : null;
  const pullRequestOf = (repository: RepositoryState, one: PullRequestState) => ({
    __typename: "PullRequest",
    id: one.node,
    number: one.number,
    url: urlOf(repository, one),
    state: one.state.toUpperCase(),
    baseRefName: one.base,
    body: one.body,
    isCrossRepository: one.isFromFork,
    author: one.author,
    mergedAt: one.state === "merged" ? "2026-12-26T10:00:00Z" : null,
    mergeCommit: one.state === "merged" && one.mergeCommit ? { oid: one.mergeCommit } : null,
    repository: { databaseId: repository.number, nameWithOwner: repository.name },
    comments: ({ first, after }: { first: number; after?: string | null }) => {
      const start = Number(after ?? 0);
      const end = start + first;
      return {
        nodes: one.comments.slice(start, end).map((each) => commentOf(repository, each)),
        pageInfo: { hasNextPage: end < one.comments.length, endCursor: String(end) },
      };
    },
  });
  const commentOf = ({ name: nameWithOwner }: RepositoryState, comment: CommentState) => ({
    __typename: "IssueComment",
    id: nodeOf(comment),
    fullDatabaseId: String(comment.number),
    body: comment.body,
    author: comment.author,
    repository: { nameWithOwner },
  });
  const commented = (node: string) =>
    allIn(state)
      .filter(({ comment }) => nodeOf(comment) === node)
      .map(({ repository, comment }) => commentOf(repository, comment))[0];
  const followed = (node: string) =>
    state.repositories.flatMap((repository) =>
      repository.pullRequests
        .filter((one) => one.node === node)
        .map((one) => pullRequestOf(repository, one)),
    )[0];
  type Page = { first: number; after?: string | null; headRefName: string };
  function answer(found: RepositoryState | undefined) {
    if (found === undefined) return undefined;
    // Once for each answer: a test may look for them on the disk.
    const { branches } = found;
    return {
      __typename: "Repository",
      databaseId: found.number,
      id: found.node,
      nameWithOwner: found.name,
      isArchived: found.isArchived ?? false,
      isPrivate: found.hasApp === undefined,
      ref: ({ qualifiedName }: { qualifiedName: string }) =>
        refIn({ branches }, qualifiedName.replace("refs/heads/", "")),
      refs: ({ refPrefix, first }: { refPrefix: string; first: number }) => ({
        nodes: Object.keys(branches)
          .filter((name) => `refs/heads/${name}`.startsWith(refPrefix))
          .slice(0, first)
          .map((name) => refIn({ branches }, name)),
      }),
      pullRequests({ first, after, headRefName }: Page) {
        const all = found.pullRequests.filter(({ head }) => head === headRefName);
        const start = Number(after ?? 0);
        const end = start + first;
        return {
          nodes: all.slice(start, end).map((one) => pullRequestOf(found, one)),
          pageInfo: { hasNextPage: end < all.length, endCursor: String(end) },
        };
      },
    };
  }

  /** The request for a pull request. */
  function create(path: string, asked: Asked) {
    if (state.fates.shift() === "refused")
      return { status: 403, body: { message: "Resource not accessible by integration" } };
    const found = byName(state, path.replace(/^\/repos\/(.+)\/pulls$/, "$1"));
    if (found === undefined) return { status: 404, body: { message: "Not Found" } };
    const error = errorOf(found, asked);
    if (error) return { status: 422, body: { message: "Validation Failed", errors: [error] } };
    const one = addPullRequest(found, { ...asked, author: factory });
    const { number, node: node_id } = one;
    return { status: 201, body: { number, node_id, html_url: urlOf(found, one) } };
  }

  function created(path: string, body: string) {
    const [, name = "", number] = /^\/repos\/(.+)\/issues\/(\d+)\/comments$/.exec(path) ?? [];
    const one = byName(state, name)?.pullRequests.find((each) => String(each.number) === number);
    return one && { one, write: () => addComment(one, body, factory), status: 201 };
  }
  function edited(path: string, body: string) {
    const id = path.split("/issues/comments/")[1];
    const known = allIn(state).find(({ comment }) => String(comment.number) === id);
    if (!known) return undefined;
    const { pullRequest: one, comment } = known;
    return { one, write: () => Object.assign(comment, { body }), status: 200 };
  }
  /** The request that creates a comment, or changes one. */
  function write(method: string, path: string, { body }: { body: string }) {
    const found = method === "POST" ? created(path, body) : edited(path, body);
    if (!found) return { status: 404, body: { message: "Not Found" } };
    const locked = "Unable to create comment because issue is locked.";
    if (found.one.isLocked) return { status: 403, body: { message: locked } };
    const comment = found.write();
    return {
      status: found.status,
      body: { id: comment.number, node_id: nodeOf(comment), body: comment.body },
    };
  }

  return {
    rest({ method, path, body }) {
      if (path === "/installation/repositories?per_page=100") {
        const installed = state.repositories.filter(({ hasApp }) => hasApp !== null);
        const repositories = installed.map(({ number }) => ({ id: number }));
        return { status: 200, body: { total_count: installed.length, repositories } };
      }
      if (/\/issues\/(?:comments\/\d+|\d+\/comments)$/.test(path))
        return write(method, path, body as { body: string });
      if (method !== "POST" || !path.endsWith("/pulls")) throw new Error(`${method} ${path}`);
      const { draft: isDraft, ...asked } = body as Omit<Asked, "isDraft"> & { draft: boolean };
      return create(path, { ...asked, isDraft });
    },
    graphql: {
      query: {
        repository: ({ owner, name }: { owner: string; name: string }) =>
          answer(byName(state, `${owner}/${name}`)),
        node: ({ id }: { id: string }) =>
          answer(byNode(state, id)) ?? followed(id) ?? commented(id),
      },
      mutation: {},
    },
  };
}
