import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { inspect } from "node:util";
import { expect, onTestFinished } from "vitest";
import { controlledClock } from "../../src/controlled-clock/index.ts";
import { createGitHub, type Account, type GitHub, type Send } from "../../src/github/index.ts";
import { createLog } from "../../src/log/index.ts";
import { openRateLimiter } from "../../src/rate-limiter/index.ts";

export const today = (time: string) => `2026-12-24T${time}.000Z`;
export const secondsOf = (time: string) =>
  String(Temporal.Instant.from(today(time)).epochMilliseconds / 1000);
export const tokenAt = (number: number) => "gh" + "s_" + String(number).padStart(36, "x");
export const newKey = () =>
  generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

/** Of every test: to make one takes longer than what most of them do. */
const firstKey = newKey();

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
/** What `fetch` rejects with. */
export const failure = (code: string, secret = "") =>
  Object.assign(new TypeError(`fetch failed ${secret}`), {
    cause: Object.assign(new Error(`${code} ${secret}`), { code }),
  });

export type Sent = {
  method: string;
  path: string;
  authorization: string;
  init: RequestInit;
  from: Parameters<Send>[2];
  at: string;
};
type Answer = (sent: Sent) => Response | Promise<Response>;

/** GitHub as the scenario needs it, from 10:00:00 on, with the mechanisms that talk to it. */
export async function startProvider() {
  const folder = await mkdtemp(join(tmpdir(), "github-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const clock = controlledClock(today("10:00:00"));
  const keys = [firstKey];
  const keyPath = join(folder, "app.pem");
  await writeFile(keyPath, keys[0]!.privateKey, { mode: 0o600 });
  const file = join(folder, "provider-limits.json");

  const sent: Sent[] = [];
  const lines: string[] = [];
  /** Everything the mechanism lets out, but the environment of `git`. */
  const seen: unknown[] = [];
  let tokens = 0;

  const provider = {
    clock,
    file,
    keyPath,
    keys,
    sent,
    lines,
    account: { kind: "known", appId: 1, privateKeyPath: keyPath } as Account,
    /** The accounts of the next questions, before `account`. */
    nextAccounts: [] as Account[],
    installations: [{ id: 7, suspended_at: null }] as unknown,
    /** What the modules asked for: not the installations, the token nor the identity. */
    asked: () => sent.filter(({ from }) => from.module !== null),
    /** Each one replaces the usual answer. */
    onAsked: (() => json({})) as Answer,
    onToken: (() =>
      json(
        {
          token: tokenAt(++tokens),
          expires_at: clock.now().add({ hours: 1 }).toString({ smallestUnit: "second" }),
          permissions: { issues: "write" },
        },
        201,
      )) as Answer,
    onApp: (() => json({ id: 1, slug: "the-factory" })) as Answer,

    /** Creates the mechanisms, as each start of the Controller does. */
    async open(module = "steering") {
      const log = createLog(
        "shared",
        clock,
        () => {},
        (line) => lines.push(line),
      );
      const limiter = await openRateLimiter({ file, clock, log });
      const github = createGitHub({
        limiter,
        clock,
        send,
        account: async () => provider.nextAccounts.shift() ?? provider.account,
      });
      return { limiter, of: (name: string) => watch(github.of(name)), ...watch(github.of(module)) };
    },
    /** Waits until so many requests of the modules left. */
    async left(times: number) {
      while (provider.asked().length < times) await setImmediate();
      expect(provider.asked()).toHaveLength(times);
    },
  };

  const send: Send = async (url, init, from) => {
    const { origin, pathname, search } = new URL(url);
    expect(origin).toBe("https://api.github.com");
    const at = clock.now().toString({ fractionalSecondDigits: 3 });
    const authorization = new Headers(init.headers).get("authorization") ?? "";
    const one = { method: init.method!, path: pathname + search, authorization, init, from, at };
    sent.push(one);
    if (from.module !== null) return provider.onAsked(one);
    if (pathname === "/app/installations") return json(provider.installations);
    return pathname === "/app" ? provider.onApp(one) : provider.onToken(one);
  };

  function watch(github: GitHub): GitHub {
    const record =
      <Input extends unknown[], Output>(work: (...input: Input) => Promise<Output>) =>
      async (...input: Input) => {
        try {
          const reply = await work(...input);
          seen.push(reply);
          return reply;
        } catch (error) {
          seen.push(error);
          throw error;
        }
      };
    return {
      ...github,
      rest: record((r) => github.rest(r)),
      graphql: record((r) => github.graphql(r)),
      self: record(() => github.self()),
      permissions: record(() => github.permissions()),
      checkCredential: record(() => github.checkCredential()),
    };
  }

  onTestFinished(() => {
    const shown = inspect([seen, lines], { depth: 20, maxStringLength: null });
    const bodies = keys.map(({ privateKey }) => privateKey.split("\n")[1]!);
    const used = sent.map(({ authorization }) => authorization.replace("Bearer ", ""));
    for (const secret of [...used, ...bodies]) expect(shown).not.toContain(secret);
  });
  return provider;
}
