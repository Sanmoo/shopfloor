import type { runGit } from "@factory/shared/command";
import type { Answered, GitHub, NotDone } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import { z } from "zod";
import type { CodeHost } from "../application/ports.ts";
import type { Repository } from "../domain/repository.ts";
import { readBranch, refOf } from "./branch-query.ts";
import { readComment } from "./comment-query.ts";
import { commandIn, createGit } from "./git.ts";
import { endOfPush } from "./push-output.ts";
import { addressOf, folderIn } from "./repositories.ts";
import { findRepository, logUnanswered } from "./repository-query.ts";

const byName = `
  query ($owner: String!, $name: String!) {
    rateLimit { cost }
    found: repository(owner: $owner, name: $name) { databaseId }
  }`;
const identity = z.object({ databaseId: z.int() });

const created = z.object({
  number: z.int().positive(),
  node_id: z.string().min(1),
  html_url: z.string().min(1),
});
/** Of a comment that was created or changed. */
const written = z.object({
  id: z.int().positive(),
  node_id: z.string().min(1),
  body: z.string(),
});
/** Each error says what is wrong in words, or only where it is. */
const refusal = z.object({
  message: z.string(),
  errors: z.array(z.looseObject({ message: z.string().optional() })).catch([]),
});

/** What GitHub says of a refusal. */
function messagesOf({ status, body }: Answered): string[] {
  const { data } = refusal.safeParse(body);
  if (!data) return [`HTTP ${status}`];
  const errors = data.errors.map(
    ({ message, ...where }) => message ?? Object.values(where).join(" "),
  );
  return [data.message, ...errors];
}

type Place = Pick<Repository, "number" | "name">;
type Push = Parameters<CodeHost["push"]>[0];

/** Reads and writes on GitHub what a publication needs. `directory`: of the module. */
export function createCodeHost(deps: {
  readonly directory: string;
  readonly github: Pick<GitHub, "git" | "graphql" | "permissions" | "rest" | "self">;
  readonly log: Log;
  readonly runGit: typeof runGit;
}): CodeHost {
  const { directory, github, log } = deps;
  const run = createGit(deps);
  /** The repositories that refused the last request. The access may be newer than the token in memory. */
  const refused = new Set<number>();
  async function renewAccess({ number }: Pick<Place, "number">) {
    if (refused.delete(number)) await github.permissions();
  }

  function notSent(reply: NotDone) {
    if (reply.reason === "limited" || reply.reason === "withheld") return { kind: reply.reason };
    log({ code: "github-access-failed", reason: reply.detail });
    return { kind: "not-sent" } as const;
  }

  /** Whether the name still leads to the repository. `git` only knows it by the name, and another one may have taken it. */
  async function look({ number, name }: Place, signal: AbortSignal) {
    const [owner, short] = name.split("/");
    const variables = { owner, name: short };
    const request = { purpose: "verification", query: byName, variables, signal } as const;
    const answer = await findRepository(deps, name, identity, request);
    if (answer.kind === "found")
      return answer.found.databaseId === number ? "same" : "other-repository";
    if (answer.kind === "no-access") refused.add(number);
    return answer.kind === "limited" ? "limited" : "not-sent";
  }

  /** Whether the branch keeps all that it has. When it is where it is expected, `--force-with-lease` would let commits go away. */
  async function goesAhead(what: Push, expected: string): Promise<boolean> {
    const { repository, branch, commit, signal } = what;
    const range = ["rev-list", "--max-count=1", expected, `^${commit}`];
    const lost = await run(folderIn(directory, repository.number), range, { signal });
    if (lost.kind === "done" && lost.output.length > 0)
      throw new Error(`${commit} does not come after ${expected}, in ${branch}`);
    return lost.kind === "done";
  }

  /** Does all that comes before the last question. */
  async function prepare(what: Push) {
    const { repository, commit, expected, signal } = what;
    // Without a commit, `git push` deletes the branch.
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`not a commit: "${commit}"`);
    if (expected !== null && !(await goesAhead(what, expected)))
      return { kind: "not-sent" } as const;
    await renewAccess(repository);
    const access = await github.git();
    if (access.kind !== "ready") return notSent(access);
    const found = await look(repository, signal);
    return found === "same" ? access : ({ kind: found } as const);
  }

  function createdBy(reply: Answered, { number, name }: Place) {
    if (reply.status < 300) {
      const { data, error } = created.safeParse(reply.body);
      if (data) {
        const pullRequest = { number: data.number, node: data.node_id, url: data.html_url };
        return { kind: "created", pullRequest } as const;
      }
      log({ code: "unexpected-answer", repository: name, error });
      return { kind: "uncertain" } as const;
    }
    // The repository has just received another name. The next reading brings it.
    if (reply.status < 400) return { kind: "not-sent" } as const;
    const messages = messagesOf(reply);
    if (messages.some((message) => message.startsWith("A pull request already exists")))
      return { kind: "already-exists" } as const;
    refused.add(number);
    return { kind: "refused", message: messages.join("\n") } as const;
  }

  /** With the name of the App, which tells what the Factory wrote. */
  async function readAs<Answer extends { readonly kind: string }>(
    { number }: Pick<Place, "number">,
    read: (slug: string) => Promise<Answer>,
  ) {
    await renewAccess({ number });
    const self = await github.self();
    if (self.kind === "not-done" && self.reason === "limited") return { kind: "limited" } as const;
    if (self.kind !== "known") {
      logUnanswered(log, String(number), self);
      return { kind: "inconclusive" } as const;
    }
    const answer = await read(self.slug);
    if (answer.kind === "no-access") refused.add(number);
    return answer;
  }

  function writtenBy(reply: Answered, { number, name }: Place, isNew: boolean) {
    const { status, body } = reply;
    if (status < 300) {
      const { data, error } = written.safeParse(body);
      if (data) {
        const { id, node_id: node, body: text } = data;
        return { kind: "written", written: { node, number: String(id), body: text } } as const;
      }
      log({ code: "unexpected-answer", repository: name, error });
      return { kind: "uncertain" } as const;
    }
    // The repository has just received another name. The next reading brings it.
    if (status < 400) return { kind: "not-sent" } as const;
    refused.add(number);
    // Somebody has just deleted it. The next reading says so.
    if (status === 404 && !isNew) return { kind: "not-sent" } as const;
    const message = messagesOf(reply).join("\n");
    log({ code: "comment-refused", repository: name, status, reason: message });
    return { kind: "refused", message } as const;
  }

  return {
    read: (from) => readAs(from.repository, (slug) => readBranch(deps, { ...from, slug })),
    readComment: (from) => readAs(from.repository, (slug) => readComment(deps, { ...from, slug })),

    async push(what) {
      const { repository, branch, commit, expected, confirm, signal } = what;
      const { number, name } = repository;
      const ready = await prepare(what);
      if (ready.kind !== "ready") return ready;
      const sent = `${commit}:${refOf(branch)}`;
      const lease = `--force-with-lease=${refOf(branch)}:${expected ?? ""}`;
      const args = ["push", "--porcelain", "--no-verify", lease, addressOf(name), sent];
      const command = commandIn(folderIn(directory, number), args, { env: ready.env, signal });
      if (!(await confirm())) return { kind: "withheld" };
      // Nothing waits between the answer of `confirm` and the command.
      const outcome = await deps.runGit(command);
      const end = endOfPush(outcome, sent);
      if (end.kind !== "confirmed" && end.kind !== "moved") refused.add(number);
      if (end.kind !== "uncertain" && end.kind !== "not-sent") return end;
      const code = outcome.kind === "exited" ? `code ${outcome.code}` : outcome.kind;
      log({ code: `push-${end.kind}`, repository: name, branch, reason: end.message ?? code });
      return { kind: end.kind };
    },

    async createPullRequest({ repository, branch, base, isDraft, ...rest }) {
      const { title, body, confirm, signal } = rest;
      await renewAccess(repository);
      const reply = await github.rest({
        purpose: "effect",
        confirm,
        method: "POST",
        path: `/repos/${repository.name}/pulls`,
        body: { title, head: branch, base, body, draft: isDraft },
        signal,
      });
      if (reply.kind === "answered") return createdBy(reply, repository);
      if (reply.kind === "not-done") return notSent(reply);
      const { reason } = reply;
      log({ code: "pull-request-uncertain", repository: repository.name, branch, reason });
      return { kind: "uncertain" };
    },

    async writeComment({ repository, pullRequest, comment, body, confirm, signal }) {
      await renewAccess(repository);
      const isNew = comment === null;
      const place = isNew ? `${pullRequest}/comments` : `comments/${comment}`;
      const reply = await github.rest({
        purpose: "effect",
        confirm,
        method: isNew ? "POST" : "PATCH",
        path: `/repos/${repository.name}/issues/${place}`,
        body: { body },
        signal,
      });
      if (reply.kind === "answered") return writtenBy(reply, repository, isNew);
      if (reply.kind === "not-done") return notSent(reply);
      const { reason } = reply;
      log({ code: "comment-uncertain", repository: repository.name, pullRequest, reason });
      return { kind: "uncertain" };
    },
  };
}
