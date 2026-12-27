/** A `late` request reaches the world, and only the answer waits. The others never reach it. */
export type Trouble =
  | {
      kind: "limit";
      scope: "primary" | "secondary";
      resetAt?: string;
      retryAfterSeconds?: number;
    }
  | { kind: "server-error"; status: number }
  | { kind: "dropped" }
  | { kind: "late"; ms: number };
type Failure = Exclude<Trouble, { kind: "late" }>;
export type Bucket = "core" | "graphql" | "app";
export type Quota = { limit: number; remaining: number; resetAt: string };

export const gitAddress = "https://github.com/";

/** What `fetch` rejects with when the connection drops. */
export const connectionDropped = () =>
  Object.assign(new TypeError("fetch failed"), {
    cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
  });

export const quotaHeaders = ({ limit, remaining, resetAt }: Quota) => ({
  "x-ratelimit-limit": String(limit),
  "x-ratelimit-remaining": String(remaining),
  "x-ratelimit-reset": String(Math.ceil(Temporal.Instant.from(resetAt).epochMilliseconds / 1000)),
});

function limitAnswer(
  { scope, resetAt, retryAfterSeconds }: Trouble & { kind: "limit" },
  bucket: Bucket,
  quota: Quota,
): Response {
  const isPrimary = scope === "primary";
  // Without `retry-after`, `github` reads the reset only when the quota is over.
  const remaining = isPrimary || resetAt !== undefined ? 0 : quota.remaining;
  const headers = new Headers(
    quotaHeaders({ ...quota, remaining, resetAt: resetAt ?? quota.resetAt }),
  );
  if (retryAfterSeconds !== undefined) headers.set("retry-after", String(retryAfterSeconds));
  const message = isPrimary
    ? "API rate limit exceeded for installation ID 1."
    : "You have exceeded a secondary rate limit. Please wait a few minutes before you try again.";
  return isPrimary && bucket === "graphql"
    ? Response.json({ errors: [{ type: "RATE_LIMITED", message }] }, { headers })
    : Response.json({ message }, { status: 403, headers });
}

/** What `fetch` answers, or nothing if the connection drops. */
export function answerOf(what: Failure, bucket: Bucket, quota: Quota): Response | undefined {
  switch (what.kind) {
    case "limit":
      return limitAnswer(what, bucket, quota);
    case "server-error":
      return Response.json({ message: "Server Error" }, { status: what.status });
    case "dropped":
      return undefined;
  }
}

/** What `git` uses in place of `https://github.com/`: a program that fails with the text of `git`. */
export function failingAddress(what: Failure): string {
  const reason = {
    limit: "The requested URL returned error: 403",
    "server-error": `The requested URL returned error: ${"status" in what && what.status}`,
    dropped: "Recv failure: Connection reset by peer",
  }[what.kind];
  const script = `echo "fatal: unable to access '$0/': ${reason}" >&2; exit 128`;
  // `ext::` splits the command at the spaces, but not at `% `. The address becomes the `$0`.
  return `ext::sh -c ${script.replaceAll(" ", "% ")} ${gitAddress}`;
}
