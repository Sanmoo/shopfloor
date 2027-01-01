import type { Reply } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import type { Refusal } from "../domain/trouble.ts";

/** Why nobody knows what GitHub has. */
export function refusalOf(reply: Exclude<Reply, { kind: "answered" }>, log: Log): Refusal {
  if (reply.kind === "not-done" && reply.reason === "limited")
    return { kind: "limited", until: reply.retryAt };
  // What a stop cut is not a failure of GitHub. Of what did not leave, `detail` says what to solve.
  if (reply.reason !== "aborted")
    log({ code: "github-not-read", reason: "detail" in reply ? reply.detail : reply.reason });
  return { kind: "failed", notBefore: reply.kind === "inconclusive" ? reply.retryAt : null };
}
