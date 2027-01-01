import type { GitHub } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import { z } from "zod";
import type { PullRequestReadings } from "../application/ports.ts";
import type { Sighting } from "../domain/own-pull-request.ts";
import { stateOf } from "./branch-query.ts";
import { unlessAborted } from "./candidate-targets.ts";
import { commitName, repositoryName } from "./repository-query.ts";

/** One alias for each. The same text whose cost was measured on GitHub: 1 point for 25. */
const queryOf = (
  nodes: readonly string[],
) => `query Batch(${nodes.map((_, n) => `$p${n}: ID!`).join(", ")}) {
  rateLimit { cost }
  ${nodes
    .map(
      (_, n) => `p${n}: node(id: $p${n}) { ... on PullRequest {
    id number url state mergedAt mergeCommit { oid }
    baseRefName
    repository { databaseId nameWithOwner }
  } }`,
    )
    .join("\n  ")}
}`;

const problem = z.looseObject({
  path: z.tuple([z.string()], z.union([z.string(), z.number()])),
});
/** Without a path, nobody knows what a problem is about, and nothing of the answer counts. */
const answer = z.object({
  data: z.record(z.string(), z.unknown()),
  errors: z.array(problem).default([]),
});
const pullRequest = z
  .object({
    url: z.string().min(1),
    state: z.enum(["OPEN", "CLOSED", "MERGED"]),
    mergedAt: z.string().nullable(),
    mergeCommit: z.object({ oid: commitName }).nullable(),
    baseRefName: z.string().min(1),
    repository: z.object({ nameWithOwner: repositoryName }),
  })
  // What was merged is neither open nor closed, whatever half of it says so.
  .refine(({ state, mergedAt }) => state === "MERGED" || mergedAt === null);

const landingOf = ({ mergeCommit, baseRefName, repository }: z.infer<typeof pullRequest>) =>
  mergeCommit && {
    commit: mergeCommit.oid,
    branch: baseRefName,
    repository: repository.nameWithOwner,
  };

export function createPullRequestReadings({
  github,
  log,
}: {
  readonly github: Pick<GitHub, "cycleEnded" | "graphql" | "permissions">;
  readonly log: Log;
}): PullRequestReadings {
  /** The ones that GitHub did not show. The access may be newer than the token in memory. */
  const refused = new Set<string>();
  /** The same, of a whole request. */
  let isRefused = false;

  /** `problems`: of the ones that did not come whole. */
  function readEach(nodes: readonly string[], whole: z.infer<typeof answer>, sentAt: string) {
    const found = new Map<string, Sighting>();
    const problems: object[] = [];
    for (const [n, node] of nodes.entries()) {
      const errors = whole.errors.filter(({ path }) => path[0] === `p${n}`);
      const { data: came, error } = pullRequest.safeParse(whole.data[`p${n}`]);
      if (came && errors.length === 0) {
        found.set(node, {
          sentAt,
          url: came.url,
          state: stateOf[came.state],
          landing: landingOf(came),
        });
        refused.delete(node);
      } else if (!refused.has(node)) {
        // Only the first time: nobody may ever bring it back, and each cycle asks for it.
        problems.push({ node, errors, error });
        refused.add(node);
      }
    }
    return { found, problems };
  }

  return {
    async read(nodes, signal, purpose) {
      if (isRefused || nodes.some((node) => refused.has(node)))
        // A stop does not wait for a token.
        await unlessAborted(github.permissions(), signal);
      const variables = Object.fromEntries(nodes.map((node, n) => [`p${n}`, node]));
      const query = queryOf(nodes);
      const reply = await github.graphql({ purpose, query, variables, signal });
      if (reply.kind === "not-done" && reply.reason === "limited")
        return { kind: "limited", until: reply.retryAt };
      if (reply.kind !== "answered") {
        // What a stop cut is not a problem.
        if (!signal.aborted) log({ code: "pull-requests-not-read", nodes, reason: reply.reason });
        return reply.kind === "not-done"
          ? { kind: "not-done", notBefore: null }
          : { kind: "failed", notBefore: reply.retryAt };
      }
      const { status, body, sentAt } = reply;
      const { data: whole, error } = answer.safeParse(body);
      if (error) {
        isRefused = true;
        log({
          code: "pull-requests-not-read",
          nodes,
          status,
          problems: Object(body).errors,
          error,
        });
        return { kind: "failed", notBefore: null };
      }
      isRefused = false;
      const { found, problems } = readEach(nodes, whole, sentAt);
      if (problems.length > 0) log({ code: "pull-requests-not-read", status, problems });
      return { kind: "read", found };
    },
    cycleEnded: (cycle) => github.cycleEnded(cycle),
  };
}
