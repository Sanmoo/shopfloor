import { appendFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { textOf, type Clock } from "../clock/index.ts";
import { runGit } from "../command/index.ts";
import type { GitHub, Send } from "../github/index.ts";
import type { Purpose } from "../rate-limiter/index.ts";
import { readQuery, runQuery, type Query } from "./query.ts";
import {
  answerOf,
  connectionDropped,
  failingAddress,
  gitAddress,
  quotaHeaders,
  type Bucket,
  type Quota,
  type Trouble,
} from "./trouble.ts";

export type { Trouble } from "./trouble.ts";
/** What one module sees of GitHub. The module writes only data. */
export type World = {
  rest(request: { method: string; path: string; body: unknown }): {
    status: number;
    body: unknown;
    next?: string;
  };
  /** The root objects a query runs over, in the official schema: `query` and `mutation`. */
  graphql: { readonly query: object; readonly mutation: object };
};
/** `request`: 'GET /repos/o/r' or the text of the query. */
export type Call = {
  readonly module: string | null;
  readonly purpose: Purpose | null;
  readonly at: string;
  readonly cost: number;
  readonly request: string;
};
type Permissions = Readonly<Record<string, "read" | "write" | "admin">>;
export type GitHubFake = {
  readonly send: Send;
  readonly calls: readonly Call[];
  /** Broken rules: an invalid query, no `rateLimit { cost }`, a world that threw. `send` also rejects. */
  readonly problems: readonly string[];
  /**
   * What the App may do, in the tokens issued from now on. By default, all that 0.1 asks for.
   * The fake does not check it at each request: the 403 is of the `World`.
   */
  setPermissions(permissions: Permissions): void;
  /** What happens to the next `times` requests that match. The ones of `app` and `git` have no module. */
  trouble(what: Trouble, when: { module?: string; bucket?: Bucket | "git"; times: number }): void;
  setQuota(bucket: "core" | "graphql", quota: Quota): void;
  /**
   * Creates, once, the local repository that stands for https://github.com/<name>.git, and answers its path.
   * It is a temporary folder, and the test deletes it.
   */
  repository(name: string): Promise<string>;
  /** The same access, whose `git()` also leads those addresses to the local repositories. */
  withGit(github: GitHub): GitHub;
};

type Asked = {
  method: string;
  path: string;
  body: unknown;
  bucket: Bucket;
  cost: number;
  request: string;
  /** The answer of the fake itself. */
  own?: () => Response;
  query?: Query;
};

async function createRepository(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "github-fake-"));
  const outcome = await runGit({
    args: ["init", "--quiet", "--bare", "--initial-branch=main"],
    cwd: path,
    env: {},
    timeoutSeconds: 10,
    maxOutputBytes: 10_000,
  });
  if (outcome.kind !== "exited" || outcome.code !== 0)
    throw new Error(`git init: ${JSON.stringify(outcome)}`);
  // GitHub lets who asks leave the contents out.
  await appendFile(join(path, "config"), "[uploadpack]\n\tallowFilter = true\n");
  return path;
}

export function gitHubFake(deps: {
  clock: Clock;
  worlds: Readonly<Record<string, World>>;
}): GitHubFake {
  const { clock, worlds } = deps;
  const calls: Call[] = [];
  const problems: string[] = [];
  const troubles: { what: Trouble; module?: string; bucket?: string; times: number }[] = [];
  const repositories = new Map<string, Promise<string>>();
  let permissions: Permissions = {
    metadata: "read",
    contents: "write",
    issues: "write",
    pull_requests: "write",
  };

  const inOneHour = () => clock.now().add({ hours: 1 }).toString();
  const newQuota = (limit = 5000): Quota => ({ limit, remaining: limit, resetAt: inOneHour() });
  const quotas = { core: newQuota(), graphql: newQuota(), app: newQuota() };

  function quotaOf(bucket: Bucket): Quota {
    const { limit, resetAt } = quotas[bucket];
    if (Temporal.Instant.compare(clock.now(), resetAt) >= 0) quotas[bucket] = newQuota(limit);
    return quotas[bucket];
  }

  function nextTrouble(bucket: Bucket | "git", module: string | null): Trouble | undefined {
    const found = troubles.find(
      (one) =>
        one.times > 0 && (one.module ?? module) === module && (one.bucket ?? bucket) === bucket,
    );
    if (found) found.times -= 1;
    return found?.what;
  }

  /** What no world receives: where the App is installed, its token and its identity. */
  const ofApp: Record<string, () => Response> = {
    "GET /app/installations": () => Response.json([{ id: 1, suspended_at: null }]),
    "POST /app/installations/1/access_tokens": () =>
      Response.json(
        { token: "gh" + "s_" + "x".repeat(36), expires_at: inOneHour(), permissions },
        { status: 201 },
      ),
    "GET /app": () => Response.json({ slug: "factory" }),
  };

  function read(url: string, init: RequestInit): Asked {
    const { pathname, search } = new URL(url);
    const method = String(init.method);
    const path = pathname + search;
    const body: unknown = JSON.parse((init.body as string | null) ?? "null");
    const asked = { method, path, body, request: `${method} ${path}`, cost: 1 };
    const own = ofApp[`${method} ${pathname}`];
    if (own) return { ...asked, bucket: "app", own };
    if (pathname !== "/graphql") return { ...asked, bucket: "core" };
    const text = body as { query: string };
    const query = readQuery(text);
    return { ...asked, bucket: "graphql", request: text.query, cost: query.cost, query };
  }

  async function askWorld(asked: Asked, module: string | null, quota: Quota): Promise<Response> {
    const world = worlds[String(module)];
    if (!world) throw new Error("the module has no world");
    if (asked.query) {
      const root = asked.query.isMutation ? world.graphql.mutation : world.graphql.query;
      const used = quota.limit - quota.remaining;
      return Response.json(await runQuery(asked.query, root, { ...quota, used, cost: asked.cost }));
    }
    const { method, path, body } = asked;
    const answer = world.rest({ method, path, body });
    return new Response(answer.body === null ? null : JSON.stringify(answer.body), {
      status: answer.status,
      headers: answer.next ? { link: `<https://api.github.com${answer.next}>; rel="next"` } : {},
    });
  }

  /** Answers nothing if the connection drops, and throws only if a rule is broken. */
  async function answerTo(...[url, init, from]: Parameters<Send>): Promise<Response | undefined> {
    const asked = read(url, init);
    const { bucket, cost, request } = asked;
    const at = textOf(clock.now());
    calls.push({ ...from, at, cost, request });

    const trouble = nextTrouble(bucket, from.module);
    const quota = quotaOf(bucket);
    if (trouble && trouble.kind !== "late") return answerOf(trouble, bucket, quota);
    if (quota.remaining === 0) return answerOf({ kind: "limit", scope: "primary" }, bucket, quota);
    quota.remaining = Math.max(0, quota.remaining - cost);
    const headers = Object.entries(quotaHeaders(quota));
    const response = asked.own?.() ?? (await askWorld(asked, from.module, quota));
    for (const [name, value] of headers) response.headers.set(name, value);
    if (trouble) await clock.sleep(trouble.ms, init.signal ?? undefined);
    return response;
  }

  // As an address, and not as a path: only so `git` obeys `--depth`.
  const local = () =>
    [...repositories].map(async ([name, path]) => [
      `${gitAddress}${name}.git`,
      `file://${await path}`,
    ]);

  return {
    calls,
    problems,
    async send(url, init, from) {
      const answer = await answerTo(url, init, from).catch((error: unknown) => {
        const { pathname } = new URL(url);
        problems.push(`${from.module}, ${init.method} ${pathname}: ${String(error)}`);
        throw error;
      });
      if (!answer) throw connectionDropped();
      return answer;
    },
    setPermissions(wanted) {
      permissions = wanted;
    },
    trouble(what, when) {
      if (when.module !== undefined && (when.bucket === "app" || when.bucket === "git"))
        throw new Error(`The requests of "${when.bucket}" have no module.`);
      troubles.push({ what, ...when });
    },
    setQuota(bucket, quota) {
      quotas[bucket] = { ...quota };
    },
    repository: (name) => repositories.getOrInsertComputed(name, createRepository),
    withGit: (github) => ({
      ...github,
      async git() {
        const access = await github.git();
        if (access.kind !== "ready") return access;
        const trouble = nextTrouble("git", null);
        if (trouble?.kind === "late") await clock.sleep(trouble.ms);
        // The longest address that matches wins: without a local repository, none reaches the network.
        const places =
          trouble && trouble.kind !== "late"
            ? [[gitAddress, failingAddress(trouble)]]
            : [[gitAddress, "/dev/null/"], ...(await Promise.all(local()))];
        const settings = [
          ["protocol.ext.allow", "always"],
          ...places.map(([address, place]) => [`url.${place}.insteadOf`, address]),
        ];
        const first = Number(access.env["GIT_CONFIG_COUNT"]);
        const env = { ...access.env, GIT_CONFIG_COUNT: String(first + settings.length) };
        for (const [index, [key, value]] of settings.entries())
          Object.assign(env, {
            [`GIT_CONFIG_KEY_${first + index}`]: key,
            [`GIT_CONFIG_VALUE_${first + index}`]: value,
          });
        return { kind: "ready", env };
      },
    }),
  };
}
