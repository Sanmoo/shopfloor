import { AsyncLocalStorage } from "node:async_hooks";
import { textOf, type Clock, type Instant } from "../clock/index.ts";
import { othersWait, type Purpose, type RateLimiter } from "../rate-limiter/index.ts";
import { keyFile, signIn, type App } from "./app-key.ts";
import {
  classify,
  notDone,
  origin,
  readInstant,
  retries,
  type Answered,
  type Inconclusive,
  type NotDone,
  type Received,
  type Reply,
} from "./reply.ts";

export { retries } from "./reply.ts";
export type { Answered, Inconclusive, NotDone, Reply } from "./reply.ts";
/** An effect is sent only if `confirm` says so, at the last moment. No other purpose has it. */
type Why =
  | { purpose: "effect"; confirm: () => Promise<boolean> }
  | { purpose: Exclude<Purpose, "effect">; confirm?: never };
export type GitHub = {
  rest(
    r: Why & {
      method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
      path: string;
      body?: unknown;
      signal?: AbortSignal;
    },
  ): Promise<Reply>;
  graphql(
    r: Why & { query: string; variables?: Record<string, unknown>; signal?: AbortSignal },
  ): Promise<Reply>;
  /** The environment of one `git` command. Neither kept nor logged. */
  git(): Promise<{ kind: "ready"; env: Record<string, string> } | NotDone>;
  /** The identity the Factory writes with. */
  self(): Promise<{ kind: "known"; appId: number; slug: string } | NotDone | Inconclusive>;
  /** What the App may do now, from a token issued at most 1 minute ago. */
  permissions(): Promise<{ kind: "known"; permissions: Permissions } | NotDone>;
  /** Reads the file now and asks the provider, without the token in memory. */
  checkCredential(): Promise<
    { kind: "accepted" | "refused" | "inconclusive" } | { kind: "limited"; retryAt: Instant }
  >;
  cycleEnded(r: { startedAt: Instant; endedAt: Instant; hourlyCeiling: number | null }): void;
};
type Permissions = Record<string, "read" | "write" | "admin">;
/** `from` is for the double: `fetch` ignores it. */
export type Send = (
  url: string,
  init: RequestInit,
  from: { module: string | null; purpose: Purpose | null },
) => Promise<Response>;
export type Account =
  | { kind: "known"; appId: number; privateKeyPath: string }
  | { kind: "no-account"; detail: string };

type Token = { value: string; permissions: Permissions; issuedAt: number; expiresAt: number };
/** What is known of one account. Another App, or another path of the key, starts another. */
type Session = App & {
  installation?: number | undefined;
  slug?: string;
  token?: Token | undefined;
  issuing?: Promise<Token | Stopped> | undefined;
};
/** The account changed before the request left: everything starts over, with the new one. */
type Changed = "account-changed";
type Stopped = NotDone | Changed;
type Request = {
  bucket: "core" | "graphql" | "app";
  from: Parameters<Send>[2];
  /** `periodic` and the request for a token go ahead of the others. */
  isFirst: boolean;
  method: string;
  path: string;
  body?: string | undefined;
  confirm?: (() => Promise<boolean>) | undefined;
  signal?: AbortSignal | undefined;
};

const second = 1000;
const minute = 60 * second;
/** A token serves until there is only this left. */
const tokenMargin = 5 * minute;
const longestAnswer = 15 * second;
const largestBody = 8 * 1024 * 1024;
/** `confirm` holds one of the turns: a request from it could wait for that turn forever. */
const confirming = new AsyncLocalStorage<true>();
const gaveUp = "A Factory desistiu do envio antes de ele sair.";

/** What `work` answers, or nothing if the signal aborts first. */
async function unlessAborted<T>(
  work: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T | undefined> {
  if (!signal) return work;
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const stop = () => resolve(undefined);
  signal.addEventListener("abort", stop);
  try {
    return await Promise.race([work, promise]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/** The body, or nothing if it is larger than the limit. */
async function readBody(response: Response): Promise<string | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > largestBody) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Why there is no token, when it is the provider that did not answer. */
function causeOf(reply: Answered | Inconclusive): string {
  if (reply.kind === "answered") return "a resposta não é a esperada";
  const causes: Record<Inconclusive["reason"], string> = {
    timeout: "o GitHub não respondeu em 15 segundos",
    network: "a conexão caiu",
    "server-error": `o GitHub respondeu com o erro ${reply.status}`,
    malformed: "a resposta não é um JSON válido",
    "too-large": "a resposta é grande demais",
    aborted: gaveUp,
  };
  return causes[reply.reason];
}

const unavailable = (cause: string) =>
  notDone("token-unavailable", `O GitHub não emitiu o token de acesso: ${cause}${retries}`);

/** `where`: in how many accounts the App is installed, when it is not in one that serves. */
function noAccount({ appId }: App, where: "none" | "suspended" | number): NotDone {
  if (where === "none")
    return notDone(
      "no-account",
      `O GitHub App ${appId} não está instalado em nenhuma conta. Instale-o na conta dona dos repositórios.`,
    );
  if (where === "suspended")
    return notDone(
      "no-account",
      `A instalação do GitHub App ${appId} está suspensa. Reative-a no GitHub.`,
    );
  return notDone(
    "no-account",
    `O GitHub App ${appId} está instalado em ${where} contas. Torne-o privado ou remova as outras.`,
  );
}

/** Validates the answer to the request for a token. */
function readToken({ body, sentAt }: Answered): Token | undefined {
  const { token, permissions, expires_at } = Object(body) as Record<string, unknown>;
  const expiresAt = readInstant(String(expires_at));
  if (typeof token !== "string" || !permissions || expiresAt === undefined) return undefined;
  const issuedAt = Temporal.Instant.from(sentAt).epochMilliseconds;
  return { value: token, permissions: permissions as Permissions, issuedAt, expiresAt };
}

const malformed = ({ sentAt, status }: Answered): Inconclusive => ({
  kind: "inconclusive",
  sentAt,
  reason: "malformed",
  status,
  retryAt: null,
});

function pathOf(path: string): string {
  const url = URL.parse(path, origin);
  if (url?.origin !== origin || url.pathname.startsWith("/search/"))
    throw new Error(`not a path the Factory may ask GitHub for: ${path}`);
  return url.pathname + url.search;
}

/** Once per process. `account` is called at every request; `send` is `fetch`, except in tests. */
export function createGitHub(deps: {
  limiter: RateLimiter;
  clock: Clock;
  account(): Promise<Account>;
  send?: Send;
}): { of(module: string): GitHub } {
  const { limiter, clock, send = fetch } = deps;
  const nowMs = () => clock.now().epochMilliseconds;
  const credentialOf = ({ appId }: App) => `github:${appId}`;
  let session: Session | undefined;

  async function current(): Promise<Session | NotDone> {
    const account = await deps.account();
    if (account.kind === "no-account") return notDone("no-account", account.detail);
    const { appId, privateKeyPath } = account;
    if (session?.appId !== appId || session.privateKeyPath !== privateKeyPath)
      session = { appId, privateKeyPath };
    return session;
  }

  /** Calls `work` again whenever the account changes in the middle of it. */
  async function withSession<T extends object>(
    work: (session: Session) => Promise<T | Changed>,
  ): Promise<T | NotDone> {
    if (confirming.getStore()) throw new Error("`confirm` may not ask GitHub");
    for (;;) {
      const found = await current();
      if ("kind" in found) return found;
      const answer = await work(found);
      if (answer !== "account-changed") return answer;
    }
  }

  /** With `bucket` null, only a window of the whole credential counts. */
  function limited(app: App, r: { bucket: string | null; isFirst: boolean }): NotDone | undefined {
    const until = limiter.closedUntil({
      credential: credentialOf(app),
      bucket: r.bucket,
      isFirst: r.isFirst,
    });
    return until && { kind: "not-done", reason: "limited", retryAt: textOf(until) };
  }

  /** What prevents a request from leaving now. */
  function held(app: App, r: Request): NotDone | undefined {
    return r.signal?.aborted ? notDone("aborted", gaveUp) : limited(app, r);
  }

  /** The steps of a request, after the account. */
  async function attempt(of: Session, r: Request): Promise<Reply | Changed> {
    const heldBefore = held(of, r);
    if (heldBefore) return heldBefore;
    const authorizing: Promise<{ value: string } | Stopped> =
      r.bucket === "app" ? signIn(of, Math.floor(nowMs() / second)) : tokenOf(of, r.isFirst);
    const authorization =
      (await unlessAborted(authorizing, r.signal)) ?? notDone("aborted", gaveUp);
    if (typeof authorization === "string" || "kind" in authorization) return authorization;

    const reply = await limiter.inTurn(
      { credential: credentialOf(of), isFirst: r.isFirst, signal: r.signal },
      async () => {
        if ((await current()) !== of) return "account-changed";
        const heldInTurn = held(of, r);
        if (heldInTurn) return heldInTurn;
        if (r.confirm) {
          if (!(await confirming.run(true, r.confirm))) return notDone("withheld", gaveUp);
          const heldAtLast = held(of, r);
          if (heldAtLast) return heldAtLast;
        }
        // Nothing may wait between the answer of `confirm` and `send`.
        return exchange(of, r, authorization.value);
      },
    );
    return reply ?? notDone("aborted", gaveUp);
  }

  /** Sends at once, counts and classifies. */
  async function exchange(of: Session, r: Request, authorization: string): Promise<Reply> {
    const sentAt = clock.now();
    const ended = new AbortController();
    let response: Response | undefined;
    const receive = async (): Promise<Received> => {
      try {
        response = await send(
          origin + r.path,
          {
            method: r.method,
            headers: {
              accept: "application/vnd.github+json",
              authorization: `Bearer ${authorization}`,
              "x-github-api-version": "2026-03-10",
              "content-type": "application/json",
            },
            body: r.body ?? null,
            redirect: "manual",
            signal: ended.signal,
          },
          r.from,
        );
        const text = await readBody(response);
        if (text !== undefined) return { response, text };
        return { response, failure: "too-large", code: undefined };
      } catch (error) {
        // Only the code goes on: the rest of the error may have what was sent.
        const { cause } = Object(error) as { cause?: { code?: unknown } };
        return { response, failure: "network", code: cause?.code };
      }
    };
    const timeout = clock.sleep(longestAnswer, ended.signal).then(() => undefined);
    const received = (await unlessAborted(Promise.race([receive(), timeout]), r.signal)) ?? {
      response,
      failure: r.signal?.aborted ? "aborted" : "timeout",
      code: undefined,
    };
    // Closes the connection, if it is still open, and ends the sleep.
    ended.abort();
    return conclude(of, r, { authorization, sentAt, received });
  }

  async function conclude(
    of: Session,
    r: Request,
    sent: { authorization: string; sentAt: Temporal.Instant; received: Received },
  ): Promise<Reply> {
    const { received, sentAt } = sent;
    const credential = credentialOf(of);
    const { reply, units, remaining } = classify(received, {
      sentAt: textOf(sentAt),
      isGraphQL: r.bucket === "graphql",
      now: nowMs(),
    });
    if (reply.kind === "not-done") return reply;

    limiter.count({ credential, bucket: r.bucket, ...r.from, units, remaining });
    const sentMs = sentAt.epochMilliseconds;
    if (reply.kind === "limit") {
      const bucket = reply.closes === "bucket" ? r.bucket : null;
      const saved = limiter.close({ credential, bucket, sentAt: sentMs, until: reply.until });
      // Read before the file is written, while the window is surely closed.
      const answer = limited(of, r)!;
      await saved;
      return answer;
    }
    if (reply.kind === "refused") {
      // Another request may already have a newer one.
      if (of.token?.value === sent.authorization) of.token = undefined;
      return notDone(
        "credential-refused",
        `O GitHub recusou a chave do App ${of.appId}. Troque \`${keyFile(of)}\`.`,
      );
    }
    if (reply.kind === "answered" && r.bucket !== "app") await limiter.answered(credential, sentMs);
    return reply;
  }

  const askAsApp = (of: Session, isFirst: boolean, method: string, path: string) =>
    attempt(of, { bucket: "app", from: { module: null, purpose: null }, isFirst, method, path });

  /** The answer to a request for a token, or to where the App is installed. */
  async function askForToken(of: Session, method: string, path: string) {
    const reply = await askAsApp(of, true, method, path);
    if (reply === "account-changed") return reply;
    if (reply.kind === "inconclusive") return unavailable(causeOf(reply));
    if (reply.kind === "not-done")
      return reply.reason === "not-sent" ? unavailable(reply.detail.replace(retries, "")) : reply;
    if (reply.status < 300) return reply;
    of.installation = undefined;
    return noAccount(of, reply.status === 403 ? "suspended" : "none");
  }

  async function findInstallation(of: Session): Promise<{ id: number } | Stopped> {
    const reply = await askForToken(of, "GET", "/app/installations?per_page=100");
    if (typeof reply === "string" || reply.kind === "not-done") return reply;
    if (!Array.isArray(reply.body)) return unavailable(causeOf(reply));
    const [only, ...others] = reply.body as { id: number; suspended_at?: string | null }[];
    if (!only) return noAccount(of, "none");
    if (others.length > 0) return noAccount(of, others.length + 1);
    return only.suspended_at ? noAccount(of, "suspended") : only;
  }

  async function issue(of: Session): Promise<Token | Stopped> {
    if (of.installation === undefined) {
      const found = await findInstallation(of);
      if (typeof found === "string" || "kind" in found) return found;
      of.installation = found.id;
    }
    const path = `/app/installations/${of.installation}/access_tokens`;
    const reply = await askForToken(of, "POST", path);
    if (typeof reply === "string" || reply.kind === "not-done") return reply;
    return (of.token = readToken(reply)) ?? unavailable(causeOf(reply));
  }

  /** The one in memory, or a new one, asked for once for everybody who waits. */
  async function tokenOf(
    of: Session,
    isFirst: boolean,
    oldest = Number.POSITIVE_INFINITY,
  ): Promise<Token | Stopped> {
    const { token } = of;
    const now = nowMs();
    if (token && token.expiresAt - now > tokenMargin && now - token.issuedAt <= oldest)
      return token;
    of.issuing ??= issue(of).finally(() => {
      of.issuing = undefined;
    });
    const answer = await of.issuing;
    const isLimited =
      typeof answer === "object" && "reason" in answer && answer.reason === "limited";
    if (!isLimited || isFirst) return answer;
    // The request for a token may leave at the end of the window, and who waits for it, only later.
    const retryAt = Temporal.Instant.from(answer.retryAt).add({ milliseconds: othersWait });
    return { ...answer, retryAt: textOf(retryAt) };
  }

  return {
    of(module) {
      const ask = (why: Why, r: Pick<Request, "bucket" | "method" | "path" | "body" | "signal">) =>
        withSession((of) =>
          attempt(of, {
            ...r,
            from: { module, purpose: why.purpose },
            isFirst: why.purpose === "periodic",
            confirm: why.confirm,
          }),
        );
      const others = { isFirst: false };

      return {
        async rest({ method, path, body, signal, ...why }) {
          return ask(why, {
            bucket: "core",
            method,
            path: pathOf(path),
            body: body === undefined ? undefined : JSON.stringify(body),
            signal,
          });
        },
        async graphql({ query, variables, signal, ...why }) {
          const body = JSON.stringify({ query, variables });
          return ask(why, { bucket: "graphql", method: "POST", path: "/graphql", body, signal });
        },
        git: () =>
          withSession(async (of) => {
            const token = await tokenOf(of, false);
            if (typeof token === "string" || "kind" in token) return token;
            // Only now: another request may close the credential while the token comes.
            const closed = limited(of, { bucket: null, ...others });
            if (closed) return closed;
            const basic = Buffer.from(`x-access-token:${token.value}`).toString("base64");
            return {
              kind: "ready",
              env: {
                GIT_CONFIG_COUNT: "1",
                GIT_CONFIG_KEY_0: "http.https://github.com/.extraHeader",
                GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
              },
            };
          }),
        self: () =>
          withSession(async (of) => {
            if (of.slug === undefined) {
              const reply = await askAsApp(of, false, "GET", "/app");
              if (reply === "account-changed" || reply.kind !== "answered") return reply;
              const { slug } = Object(reply.body) as { slug?: unknown };
              if (typeof slug !== "string") return malformed(reply);
              of.slug = slug;
            }
            return { kind: "known", appId: of.appId, slug: of.slug };
          }),
        permissions: () =>
          withSession(async (of) => {
            const token =
              limited(of, { bucket: "app", ...others }) ?? (await tokenOf(of, false, minute));
            if (typeof token === "string" || "kind" in token) return token;
            return { kind: "known", permissions: token.permissions };
          }),
        async checkCredential() {
          const reply = await withSession((of) => askAsApp(of, false, "GET", "/app"));
          if (reply.kind === "answered" && reply.status < 300) return { kind: "accepted" };
          if (reply.kind !== "not-done") return { kind: "inconclusive" };
          if (reply.reason === "limited") return { kind: "limited", retryAt: reply.retryAt };
          return { kind: reply.reason === "credential-refused" ? "refused" : "inconclusive" };
        },
        cycleEnded: (cycle) => limiter.cycleEnded(module, cycle),
      };
    },
  };
}
