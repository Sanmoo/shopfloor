import type { Change } from "../domain/change.ts";
import {
  noAnswer,
  otherRepository,
  providerRefused,
  workflowChangedHere,
  workflowChangedOnTarget,
} from "../domain/fact.ts";
import type { End } from "../domain/publication.ts";
import { endAfter, nameRefused } from "../domain/publish-checks.ts";
import type { Sender } from "./advance.ts";
import type { CodeHost } from "./ports.ts";

const longestMessage = 1500;
/** `message`: what GitHub wrote. */
export const refusedWith = (message: string): End => ({
  kind: "refused",
  fact: providerRefused,
  details: { kind: "message", message: message.slice(-longestMessage) },
});

export function createSendBranch(codeHost: Pick<CodeHost, "read" | "push">): Sender {
  /** Where the branch is, after a sending whose end nobody knows. */
  async function look(
    { branch, identity }: Change,
    version: string | null,
    expected: string | null,
    signal: AbortSignal,
  ): Promise<End> {
    const from = { repository: identity!, branch, purpose: "reconciliation", signal } as const;
    const seen = await codeHost.read(from);
    return seen.kind === "read" ? endAfter(version, expected, seen.tip) : { kind: "unread" };
  }

  return {
    async send({ publication, change, repository, expected, workflows, confirm, signal }) {
      const { version } = publication.asked;
      const { base, branch } = change;
      const what = { repository, branch, commit: version!, expected, confirm, signal };
      const pushed = await codeHost.push(what);
      switch (pushed.kind) {
        case "confirmed":
        case "uncertain":
          return { kind: pushed.kind };
        case "moved":
          return await look(change, version, expected, signal);
        case "name-taken":
          return nameRefused(pushed.reference);
        case "workflow-refused": {
          const { path } = pushed;
          const isHere = workflows.includes(path);
          const fact = isHere ? workflowChangedHere(path) : workflowChangedOnTarget(path, base);
          return { kind: "refused", fact, details: null };
        }
        case "refused":
          return refusedWith(pushed.message);
        case "other-repository":
          return { kind: "held", fact: otherRepository, details: null };
        case "withheld":
        case "limited":
        case "not-sent":
          return { kind: "waits", fact: noAnswer };
      }
    },
    find: ({ asked, branch }, change, signal) =>
      look(change, asked.version, branch.sending!.expected, signal),
  };
}
