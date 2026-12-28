import { setTimeout as sleep } from "node:timers/promises";
import { owner } from "../../github-cli.ts";
import {
  addressOf,
  type App,
  bodyOf,
  call,
  type LocalRepository,
  mainOf,
  type Push,
  type Reply,
} from "./github.ts";
import type { Query } from "./queries.ts";
import { deleteBranches, mark, privateRepository } from "./restore.ts";
import { clean, keep } from "./samples.ts";

export interface Proof {
  readonly name: string;
  /** What to do when it does not pass. */
  readonly otherwise: string;
  /** The result, in words for the person. Throws when it does not pass. */
  run(): Promise<string>;
}

export const passed = "passou";

export interface Tools {
  readonly app: App;
  /** Of the App, and only one, except in the proof about a new one. */
  readonly token: string;
  readonly person: string;
  readonly local: LocalRepository;
  readonly signal: AbortSignal;
}

export interface Created {
  readonly number: number;
  readonly id: number;
  readonly node_id: string;
}

export const path = `/repos/${owner}/${privateRepository}`;

export type Steps = ReturnType<typeof createSteps>;

/** What several proofs do. */
export function createSteps({ app, token, person, local, signal }: Tools) {
  const asApp = async (method: string, target: string, body?: object): Promise<Reply> => {
    signal.throwIfAborted();
    return call(token, method, target, body);
  };
  const pause = (seconds: number): Promise<void> => sleep(seconds * 1000, undefined, { signal });

  const push = async (
    credential: string,
    commit: string,
    branch: string,
    repository = privateRepository,
    expected = "",
  ): Promise<Push> => {
    const ref = refOf(branch);
    const args = [
      "push",
      "--porcelain",
      "--no-verify",
      `--force-with-lease=${ref}:${expected}`,
      addressOf(repository),
      `${commit}:${ref}`,
    ];
    return { args, ...(await local.runGit(args, credential)) };
  };

  /** A new one, over `main`. */
  const commit = (
    file = "prova.txt",
    content = "Prova\n",
    repository = privateRepository,
  ): Promise<string> => local.commit(mainOf(repository), file, content);

  /** A new one, that has to be there for what comes next. */
  const branch = async (name: string): Promise<void> => {
    expectAccepted(await push(token, await commit(), name));
  };

  return {
    app,
    token,
    person,
    local,
    asApp,
    pause,
    push,
    commit,
    branch,

    issue: (title: string, labels: readonly string[] = []): Promise<Created> =>
      bodyOf(asApp("POST", `${path}/issues`, { title: `${mark}: ${title}`, labels })),

    pullRequest: async (head: string, body: string): Promise<Created> => {
      await branch(head);
      return bodyOf(asApp("POST", `${path}/pulls`, pullRequestOf(head, body)));
    },

    query: (asked: Query): Promise<Reply> => asApp("POST", "/graphql", asked),

    /** The last answer, if none of them serves: GitHub may take some seconds to show what it accepted. */
    until: async (
      read: () => Promise<Reply>,
      serves: (reply: Reply) => boolean,
    ): Promise<Reply> => {
      for (let left = 10; ; left -= 1) {
        const reply = await read();
        if (left === 0 || serves(reply)) return reply;
        console.log("  O GitHub ainda não mostra o esperado: leio de novo em 3 s.");
        await pause(3);
      }
    },

    /** Undone here because the next proofs need it, and again at the end, where a failure is told. */
    during: async <Changed, Result>(
      change: () => Promise<Changed>,
      work: (changed: Changed) => Promise<Result>,
      undo: () => Promise<unknown>,
    ): Promise<Result> => {
      try {
        return await work(await change());
      } finally {
        await undo().catch(ignore);
      }
    },

    deleteNow: (repository: string, branch: string): Promise<void> =>
      deleteBranches(local.git, person, repository, [refOf(branch)]).catch(ignore),
  };
}

const ignore = (): void => {
  // `restore`, at the end, tries it again, and then a failure is told.
};

const refOf = (branch: string): string => `refs/heads/${mark}/${branch}`;

export const pullRequestOf = (branch: string, body: string) => ({
  title: `${mark}: ${branch}`,
  head: `${mark}/${branch}`,
  base: "main",
  body,
  draft: false,
});

/** The line in which `git push --porcelain` says what happened to the branch. */
export const lineOf = ({ stdout }: Push): string =>
  stdout.split("\n").find((line) => line.includes("\t")) ?? "";

export const isAccepted = ({ code }: Push): boolean => code === 0;

function expectAccepted(push: Push): void {
  if (!isAccepted(push)) throw new Error(`o \`git push\` falhou: ${push.stderr.trim()}`);
}

/** Keeps the push only if the line of the branch has one of the `expected` texts. Returns that line. */
export function keepPush(name: string, push: Push, ...expected: readonly string[]): string {
  const line = lineOf(push);
  if (!expected.some((text) => line.includes(text)))
    throw new Error(
      `${name}: o \`git push\` devia responder «${expected.join("» ou «")}», e respondeu «${line || push.stderr.trim()}»`,
    );
  keep(name, push);
  return line;
}

/** Keeps the answer only if it is the one that the sample shows. */
export function keepReply(name: string, reply: Reply, status: number, message = ""): Reply {
  // Clean before the cut: a piece of a credential would not be recognized.
  const said = clean(JSON.stringify(reply.body));
  if (reply.status !== status || !said.includes(message))
    throw new Error(
      `${name}: o GitHub devia responder ${status}${message && `, com «${message}»`}, e respondeu ${reply.status}: ${said.slice(0, 300)}`,
    );
  keep(name, reply);
  return reply;
}

/** What a query found, by alias, with nothing in the place of what did not come. */
export function dataOf<Data>({ status, body }: Reply): Partial<Data> {
  const { data, errors } = Object(body) as { data?: Partial<Data> | null; errors?: unknown };
  if (status !== 200 || errors !== undefined)
    throw new Error(`a consulta respondeu ${status}: ${JSON.stringify(errors ?? body)}`);
  return data ?? {};
}
