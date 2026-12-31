import { mkdir, mkdtempDisposable } from "node:fs/promises";
import { join } from "node:path";
import type { runGit } from "@factory/shared/command";
import { type Answered, type GitHub, type NotDone, retries } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import { z } from "zod";
import type { CandidateTargets, FolderRead, NotRead } from "../application/ports.ts";
import { quoted } from "../domain/fact.ts";
import { createCommittedFiles } from "./committed-files.ts";
import { createGit, type Ran } from "./git.ts";
import { addressOf, folderIn } from "./repositories.ts";
import { repositoryName } from "./repository-query.ts";

type Asked = Parameters<CandidateTargets["look"]>[0][number];
type Looked = Awaited<ReturnType<CandidateTargets["look"]>>["repositories"][number];

const silent: NotRead = { kind: "silent" };
/** The limit of a Declaration in Resources, which refuses more than these by the number alone. Never below that one: the files would come empty, and could pass. */
const maxFiles = 64;

/** Between quotes, GraphQL reads the same escapes that JSON writes. */
const queryOf = (asked: readonly Asked[]) => `
  query {
    rateLimit { cost }
    ${asked
      .map(({ repository, branch }, index) => {
        const [owner, name] = repository.split("/").map((part) => JSON.stringify(part));
        const ref = `ref(qualifiedName: ${JSON.stringify(`refs/heads/${branch}`)}) { id }`;
        return `r${index}: repository(owner: ${owner}, name: ${name}) { ...One ${ref} }`;
      })
      .join("\n")}
  }
  fragment One on Repository { databaseId nameWithOwner isArchived isPrivate }`;

const text = z.string().optional().catch(undefined);
const problem = z.object({
  type: text,
  message: text,
  path: z.array(z.union([z.string(), z.number()])).min(1),
});
/** Without a path, nobody knows what a problem is about, and nothing of the answer counts. */
const answer = z.object({
  data: z.record(z.string(), z.unknown()),
  errors: z.array(problem).default([]),
});
const shape = z.object({
  databaseId: z.int().positive(),
  nameWithOwner: repositoryName,
  isArchived: z.boolean(),
  isPrivate: z.boolean(),
  ref: z.object({ id: z.string() }).nullable(),
});
const installedPage = z.object({
  total_count: z.int(),
  repositories: z.array(z.object({ id: z.int() })),
});
const denial = z.object({ status: z.literal(403), body: z.object({ message: z.string() }) });

/** Who is asking corrects what the text says: nothing tries again alone. */
function notReadBy(reply: NotDone): NotRead {
  if (reply.reason === "limited") return { kind: "limited", retryAt: reply.retryAt };
  if (reply.reason === "aborted") return silent;
  return { kind: "refused", reason: reply.detail.replace(retries, ".") };
}
const deniedBy = (message: string): NotRead => ({
  kind: "refused",
  reason: `O GitHub respondeu: ${quoted(message)}.`,
});
const notReadIn = (ran: Exclude<Ran, { kind: "done" }>): NotRead =>
  ran.kind === "refused"
    ? { kind: "refused", reason: `O \`git\` respondeu: ${quoted(ran.reason)}.` }
    : silent;

/** undefined: the signal came first. */
async function unlessAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  signal.addEventListener("abort", () => resolve(undefined));
  if (signal.aborted) resolve(undefined);
  return await Promise.race([promise, work]);
}

/** `incoming`: where a repository is while it is read. */
export function createCandidateTargets(deps: {
  incoming: string;
  github: Pick<GitHub, "git" | "graphql" | "permissions" | "rest">;
  log: Log;
  runGit: typeof runGit;
}): CandidateTargets {
  const { incoming, github, log } = deps;
  const run = createGit(deps);

  /** The whole answer has another form. A refusal says why. */
  function unexpected({ status, body }: Answered, about: Record<string, unknown>): NotRead {
    log({ code: "unexpected-answer", status, ...about });
    const { data: denied } = denial.safeParse({ status, body });
    return denied ? deniedBy(denied.body.message) : silent;
  }

  /** Which of these repositories have the App. The numbers never change, and a name does. */
  async function readInstalled(
    wanted: readonly number[],
    signal: AbortSignal,
  ): Promise<ReadonlySet<number> | NotRead> {
    const seen = new Set<number>();
    const hasAll = () => wanted.every((number) => seen.has(number));
    let total = 0;
    let path: string | null = "/installation/repositories?per_page=100";
    while (path !== null && !hasAll()) {
      const reply = await github.rest({ purpose: "on-demand", method: "GET", path, signal });
      if (reply.kind !== "answered") return reply.kind === "not-done" ? notReadBy(reply) : silent;
      const { data: page, error } = installedPage.safeParse(reply.body);
      if (error) return unexpected(reply, { path, error });
      for (const { id } of page.repositories) seen.add(id);
      // One that goes away meanwhile pulls the others back, over the end of a page that has already come.
      total = Math.max(total, page.total_count);
      path = reply.next;
    }
    // With a page that did not come, or a list that moved meanwhile, one that is missing may be there.
    return seen.size < total && !hasAll() ? silent : seen;
  }

  function readRepository(
    { data, errors }: z.infer<typeof answer>,
    alias: string,
    repository: string,
  ) {
    const found = data[alias];
    const problems = errors.filter(({ path }) => path[0] === alias);
    // With another error, a null does not mean that it does not exist.
    if (found === null && problems.every(({ type }) => type === "NOT_FOUND"))
      return { kind: "missing" } as const;
    const { data: read, error } = shape.safeParse(found);
    if (error || problems.length > 0) {
      log({ code: "unexpected-answer", repository, problems, error });
      // It exists, and something keeps the App out: the list of addresses of the organization, for one.
      const denied = problems.find(({ type }) => type === "FORBIDDEN");
      return denied?.message === undefined ? silent : deniedBy(denied.message);
    }
    const { databaseId: number, nameWithOwner: name, isArchived, isPrivate, ref } = read;
    return { kind: "found", number, name, isArchived, isPrivate, hasBranch: ref !== null } as const;
  }

  /** `directory`: with an empty repository, as the folder of the module. */
  async function readFrom(
    directory: string,
    { name, branch, folder, signal }: Parameters<CandidateTargets["readFolder"]>[0],
    env: Record<string, string>,
  ): Promise<FolderRead> {
    const cwd = folderIn(directory, 0);
    const fetch = (...args: string[]) =>
      run(cwd, ["fetch", "--quiet", "--no-tags", ...args], { env, signal });
    const address = addressOf(name);
    const commit = "refs/heads/candidate";
    // Only the names of the files of the tip: nothing of the history, and no content yet.
    const tip = [address, `+refs/heads/${branch}:${commit}`];
    const brought = await fetch("--depth=1", "--filter=blob:none", ...tip);
    if (brought.kind !== "done") return notReadIn(brought);

    const files = createCommittedFiles({ ...deps, directory, stopping: signal });
    const from = { number: 0, commit, folder };
    const listed = await files.listFolder(from);
    if (listed.kind === "listed") {
      if (listed.files.length > maxFiles) return { kind: "read", files: listed.files };
      // Without any object, `git` would bring the main branch.
      if (listed.objects.length > 0) {
        // To GitHub, who has the commit has its files, and it would send none of them: `--refetch` does not tell it.
        const filled = await fetch("--refetch", address, ...listed.objects);
        if (filled.kind !== "done") return notReadIn(filled);
      }
    }
    const found = listed.kind === "listed" ? await files.readFolder(from) : listed;
    if (found.kind === "read") return found;
    const { kind } = found;
    // It has just come: only this machine could have lost it, and the `log` has the reason.
    return kind === "damaged" || kind === "failed" ? silent : { kind };
  }

  return {
    async look(asked, signal) {
      // Before the query: with an older token, GitHub hides a repository that the team has just given.
      const allowed = await unlessAborted(github.permissions(), signal);
      if (allowed?.kind !== "known") {
        const why = allowed ? notReadBy(allowed) : silent;
        return { permissions: null, repositories: asked.map(() => why) };
      }
      const { permissions } = allowed;
      const none = (why: NotRead) => ({ permissions, repositories: asked.map(() => why) });
      const reply = await github.graphql({ purpose: "on-demand", query: queryOf(asked), signal });
      if (reply.kind !== "answered")
        return none(reply.kind === "not-done" ? notReadBy(reply) : silent);
      const { data: whole, error } = answer.safeParse(reply.body);
      if (error) return none(unexpected(reply, { problems: Object(reply.body).errors, error }));
      const read = asked.map(({ repository }, index) =>
        readRepository(whole, `r${index}`, repository),
      );
      const others = read.flatMap((one) =>
        one.kind === "found" && !one.isPrivate ? [one.number] : [],
      );
      const installed = await readInstalled(others, signal);
      const repositories = read.map((one): Looked => {
        if (one.kind !== "found") return one;
        const { number, isPrivate, ...found } = one;
        // Without the App, GitHub does not show a private one.
        const isListed = "kind" in installed ? installed : installed.has(number);
        return { ...found, hasApp: isPrivate || isListed };
      });
      return { permissions, repositories };
    },

    async readFolder(asked) {
      const { signal } = asked;
      const access = await unlessAborted(github.git(), signal);
      if (access?.kind !== "ready") return access ? notReadBy(access) : silent;

      // Without the Controller, nobody has made it yet.
      await mkdir(incoming, { recursive: true, mode: 0o700 });
      // What a fall leaves there, `recover` deletes.
      await using temporary = await mkdtempDisposable(join(incoming, "candidate-"));
      // Inside, it is as the folder of the module, with one repository: the same code reads both.
      const directory = temporary.path;
      const cwd = folderIn(directory, 0);
      await mkdir(cwd, { recursive: true });
      const created = await run(cwd, ["init", "--quiet", "--bare"], { signal });
      if (created.kind !== "done") return notReadIn(created);
      return await readFrom(directory, asked, access.env);
    },
  };
}
