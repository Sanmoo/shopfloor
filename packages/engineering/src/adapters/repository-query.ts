import type { GitHub, Inconclusive, NotDone } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import { z } from "zod";

const denials = new Set(["NOT_FOUND", "FORBIDDEN"]);
const typeOfError = z.string().optional().catch(undefined);
const failure = z.object({ errors: z.array(z.object({ type: typeOfError })).min(1) });

/** The 40 digits. */
export const commitName = z.string().regex(/^[0-9a-f]{40}$/);

/** `owner/name`. It becomes part of an address. */
export const repositoryName = z.string().regex(/^[\w.-]+\/[\w.-]+$/);

/** Without this, a publication that waits for GitHub would leave no trace. `about`: which repository. */
export function logUnanswered(log: Log, about: string, reply: NotDone | Inconclusive): void {
  // What a stop cut is not a failure of GitHub, and who meets a limit waits for an instant.
  if (reply.reason === "aborted" || reply.reason === "limited") return;
  const reason = reply.kind === "not-done" ? reply.detail : reply.reason;
  log({ code: "github-not-read", repository: about, reason });
}

/** Asks for one repository, which the query calls `found`. `about`: which one, for who reads the log. */
export async function findRepository<Found>(
  { github, log }: { github: Pick<GitHub, "graphql">; log: Log },
  about: string,
  shape: z.ZodType<Found>,
  request: Parameters<GitHub["graphql"]>[0],
): Promise<
  | { readonly kind: "found"; readonly found: Found }
  | { readonly kind: "no-access" | "limited" | "inconclusive" }
> {
  const reply = await github.graphql(request);
  if (reply.kind === "not-done" && reply.reason === "limited") return { kind: "limited" };
  if (reply.kind !== "answered") {
    logUnanswered(log, about, reply);
    return { kind: "inconclusive" };
  }
  if (reply.status === 403) return { kind: "no-access" };
  // With an error, a null in the data does not mean that it does not exist.
  const { data: broken } = failure.safeParse(reply.body);
  if (broken) {
    const isDenied = broken.errors.some(({ type = "" }) => denials.has(type));
    return { kind: isDenied ? "no-access" : "inconclusive" };
  }
  const answer = z.object({ data: z.object({ found: shape.nullable() }) });
  const { data: whole, error } = answer.safeParse(reply.body);
  if (error) {
    log({ code: "unexpected-answer", repository: about, error });
    return { kind: "inconclusive" };
  }
  const { found } = whole.data;
  return found === null ? { kind: "no-access" } : { kind: "found", found };
}
