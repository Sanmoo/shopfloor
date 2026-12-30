import type { Reply } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import type { Refusal } from "../domain/trouble.ts";

/** Why nobody knows what GitHub has. */
export function refusalOf(reply: Exclude<Reply, { kind: "answered" }>, log: Log): Refusal {
  if (reply.kind === "not-done" && reply.reason === "limited")
    return { kind: "limited", until: reply.retryAt };
  log({ code: "github-not-read", reason: reply.reason });
  return { kind: "failed", notBefore: reply.kind === "inconclusive" ? reply.retryAt : null };
}
