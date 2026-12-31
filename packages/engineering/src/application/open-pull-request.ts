import type { Change } from "../domain/change.ts";
import { descriptionOf, titleOf } from "../domain/description.ts";
import { noAnswer } from "../domain/fact.ts";
import type { End } from "../domain/publication.ts";
import { endAfterOpening } from "../domain/publish-checks.ts";
import type { Sender } from "./advance.ts";
import type { CodeHost } from "./ports.ts";
import { refusedWith } from "./send-branch.ts";

export function createOpenPullRequest(deps: {
  readonly codeHost: Pick<CodeHost, "read" | "createPullRequest">;
  /** 12 of `[a-z0-9]`. */
  readonly newMarker: () => string;
  readonly now: () => string;
}): Sender {
  const { codeHost, newMarker, now } = deps;

  /** Whether the branch has it. `alreadyExists`: GitHub says that it has one. */
  async function look(
    change: Change,
    unit: string,
    alreadyExists: boolean,
    signal: AbortSignal,
  ): Promise<End> {
    const { branch, identity } = change;
    const since = now();
    const from = { repository: identity!, branch, purpose: "reconciliation", signal } as const;
    const seen = await codeHost.read(from);
    if (seen.kind !== "read") return { kind: "unread" };
    return endAfterOpening(change, unit, seen, { since, alreadyExists });
  }

  return {
    async send({ publication, change, repository, confirm, signal }) {
      const { unit, asked } = publication;
      const { base, branch, openPullRequestAs } = change;
      const created = await codeHost.createPullRequest({
        repository,
        branch,
        base,
        title: titleOf(asked.title!),
        body: descriptionOf(unit, newMarker(), asked.body!, change.asked.footer),
        isDraft: openPullRequestAs === "draft",
        confirm,
        signal,
      });
      switch (created.kind) {
        case "created": {
          const pullRequest = { ...created.pullRequest, state: "open" } as const;
          return { kind: "linked", branch, pullRequest };
        }
        case "already-exists":
          return await look(change, unit, true, signal);
        case "refused":
          return refusedWith(created.message);
        case "withheld":
        case "limited":
        case "not-sent":
          return { kind: "waits", fact: noAnswer };
        case "uncertain":
          return { kind: "uncertain" };
      }
    },
    find: ({ unit }, change, signal) => look(change, unit, false, signal),
  };
}
