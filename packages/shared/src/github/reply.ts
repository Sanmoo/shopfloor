import type { Instant } from "../clock/index.ts";

export type Reply = Answered | NotDone | Inconclusive;
/** `next`: the path of the next page. */
export type Answered = {
  kind: "answered";
  sentAt: Instant;
  status: number;
  body: unknown;
  next: string | null;
  quota: { limit: number; remaining: number } | null;
};
/** Nothing happened at the provider. */
export type NotDone =
  | { kind: "not-done"; reason: "limited"; retryAt: Instant }
  | {
      kind: "not-done";
      reason:
        | "withheld"
        | "no-account"
        | "credential-missing"
        | "credential-refused"
        | "token-unavailable"
        | "not-sent"
        | "aborted";
      detail: string;
    };
/** Nothing is known: the effect may have happened. */
export type Inconclusive = {
  kind: "inconclusive";
  sentAt: Instant;
  reason: "timeout" | "network" | "server-error" | "malformed" | "too-large" | "aborted";
  status: number | null;
  retryAt: Instant | null;
};

/** The whole answer, or what failed and what came before it. */
export type Received =
  | { response: Response; text: string }
  | {
      response: Response | undefined;
      failure: "timeout" | "network" | "too-large" | "aborted";
      code: unknown;
    };
/** `until`, in milliseconds since 1970, is what the provider said. */
type Limit = { kind: "limit"; closes: "bucket" | "credential"; until: number | undefined };

export const origin = "https://api.github.com";
/** The end of the text of what the Factory repeats by itself. */
export const retries = ". A Factory tenta de novo.";
const refusals = new Set([403, 429]);
const longestWait = 24 * 60 * 60_000;
const notConnected = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

export const textOf = (instant: Temporal.Instant): Instant =>
  instant.toString({ fractionalSecondDigits: 3 });

export const notDone = (
  reason: Exclude<NotDone["reason"], "limited">,
  detail: string,
): NotDone => ({ kind: "not-done", reason, detail });

function parse(text: string): { json: unknown; isValid: boolean } {
  if (text === "") return { json: null, isValid: true };
  try {
    return { json: JSON.parse(text), isValid: true };
  } catch {
    // Who classifies says what it means: in a refusal, nothing.
    return { json: null, isValid: false };
  }
}

function numberIn(headers: Headers, name: string): number | undefined {
  const value = headers.get(name);
  return value !== null && /^\d+$/.test(value) ? Number(value) : undefined;
}

/** In milliseconds since 1970, or nothing if it is not a real instant. */
export function readInstant(text: string): number | undefined {
  try {
    return Temporal.Instant.from(text).epochMilliseconds;
  } catch {
    // It comes from outside. Who asks says what to do without it.
    return undefined;
  }
}

/** `Retry-After`, in seconds or as a date: `Thu, 24 Dec 2026 10:10:00 GMT`. */
function retryAfter(headers: Headers, now: number): number | undefined {
  const seconds = numberIn(headers, "retry-after");
  if (seconds !== undefined) return Math.min(now + seconds * 1000, now + longestWait);
  const [, day, month, year, time] =
    /^\w{3}, (\d\d) (\w{3}) (\d{4}) ([\d:]{8}) GMT$/.exec(headers.get("retry-after") ?? "") ?? [];
  const number = "JanFebMarAprMayJunJulAugSepOctNovDec".indexOf(month ?? "?") / 3 + 1;
  return readInstant(`${year}-${String(number).padStart(2, "0")}-${day}T${time}Z`);
}

const isEmpty = (headers: Headers) => numberIn(headers, "x-ratelimit-remaining") === 0;

/** When the quota starts over, if it is still to come. */
function resetOf(headers: Headers, now: number): number | undefined {
  const reset = (numberIn(headers, "x-ratelimit-reset") ?? 0) * 1000;
  return reset > now ? reset : undefined;
}

const secondaryEnd = (headers: Headers, now: number) =>
  retryAfter(headers, now) ?? (isEmpty(headers) ? resetOf(headers, now) : undefined);

/** What the body says of itself and, in GraphQL, each one of its errors. */
function errorsOf(body: unknown, isGraphQL: boolean): { type?: unknown; message?: unknown }[] {
  const { message, errors } = Object(body) as { message?: unknown; errors?: unknown };
  const listed: unknown[] = isGraphQL && Array.isArray(errors) ? errors : [];
  return [{ message }, ...listed.map((error) => Object(error) as { message?: unknown })];
}

const isSecondary = ({ message }: { message?: unknown }) =>
  typeof message === "string" && /secondary rate limit/i.test(message);

function limitOf(
  { status, headers }: Response,
  body: unknown,
  isGraphQL: boolean,
  now: number,
): Limit | undefined {
  const errors = errorsOf(body, isGraphQL);
  const isRefused = refusals.has(status);
  // In a 200 of REST, `message` may be the one of a commit.
  const hasMessage = (isGraphQL || isRefused) && errors.some(isSecondary);
  if (hasMessage || (isRefused && headers.has("retry-after"))) {
    return { kind: "limit", closes: "credential", until: secondaryEnd(headers, now) };
  }
  if ((isRefused && isEmpty(headers)) || errors.some(({ type }) => type === "RATE_LIMITED"))
    return { kind: "limit", closes: "bucket", until: resetOf(headers, now) };
  return status === 429 ? { kind: "limit", closes: "credential", until: undefined } : undefined;
}

/** The units of one call: only a GraphQL query says its own. */
function unitsOf(body: unknown, isGraphQL: boolean): number {
  const answer = body as { data?: { rateLimit?: { cost?: unknown } | null } | null } | null;
  const cost = isGraphQL && answer?.data?.rateLimit?.cost;
  return typeof cost === "number" ? cost : 1;
}

function nextPage(headers: Headers): string | null {
  const link = /<([^>]*)>;[^,]*rel="next"/.exec(headers.get("link") ?? "");
  const url = link && URL.parse(link[1]!);
  return url?.origin === origin ? url.pathname + url.search : null;
}

function quotaOf(headers: Headers): Answered["quota"] {
  const limit = numberIn(headers, "x-ratelimit-limit");
  const remaining = numberIn(headers, "x-ratelimit-remaining");
  return limit === undefined || remaining === undefined ? null : { limit, remaining };
}

/** The first line that matches wins. `now` is when it came. */
export function classify(
  received: Received,
  { sentAt, isGraphQL, now }: { sentAt: Instant; isGraphQL: boolean; now: number },
): {
  reply: Reply | Limit | { kind: "refused" };
  units: number;
  remaining: number | null;
} {
  const { response } = received;
  const { json: body, isValid } = parse("text" in received ? received.text : "");
  const inconclusive = (
    reason: Inconclusive["reason"],
    retryAt?: Temporal.Instant,
  ): Inconclusive => ({
    kind: "inconclusive",
    sentAt,
    reason,
    status: response?.status ?? null,
    retryAt: retryAt ? textOf(retryAt) : null,
  });

  function reply() {
    // A limit, a refusal or an error of the server is known by the headers, even when the body does not come.
    if (response) {
      const limit = limitOf(response, body, isGraphQL, now);
      if (limit) return limit;
      if (response.status === 401) return { kind: "refused" } as const;
      if (response.status >= 500) {
        const until = retryAfter(response.headers, now);
        return inconclusive(
          "server-error",
          until === undefined ? undefined : Temporal.Instant.fromEpochMilliseconds(until),
        );
      }
    }
    if ("failure" in received) {
      const code = String(received.code);
      if (!notConnected.has(code)) return inconclusive(received.failure);
      return notDone(
        "not-sent",
        `Não foi possível conectar a ${new URL(origin).host}: ${code}${retries}`,
      );
    }
    const { status, headers } = received.response;
    if (status < 300 && !isValid) return inconclusive("malformed");
    return {
      kind: "answered",
      sentAt,
      status,
      body,
      next: nextPage(headers),
      quota: quotaOf(headers),
    } as const;
  }
  return {
    reply: reply(),
    units: unitsOf(body, isGraphQL),
    remaining: (response && numberIn(response.headers, "x-ratelimit-remaining")) ?? null,
  };
}
