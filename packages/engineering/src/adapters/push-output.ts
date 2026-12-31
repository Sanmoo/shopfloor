import type { Outcome } from "@factory/shared/command";
import type { CodeHost } from "../application/ports.ts";

type Pushed = Awaited<ReturnType<CodeHost["push"]>>;
/** `message`: what GitHub wrote. */
type End =
  | Exclude<Pushed, { readonly kind: "uncertain" }>
  | { readonly kind: "uncertain"; readonly message: string | null };

const accepted = new Set([" ", "*", "="]);
/** The branch changed after GitHub told where it was. The words depend on the version of its `git`. */
const hasMoved =
  /(?:^|: )(?:reference already exists|reference does not exist|unable to resolve reference '\S+'|incorrect old value provided)$|: is at \w+ but expected \w+/m;
/** GitHub refused the first question of `git`, before any commit left. A refusal later on has other words. */
const wasDenied = /^fatal: unable to access '.+': The requested URL returned error: 403$/m;

/** What GitHub wrote. All the rest is of the `git` of this machine, which has the token. */
const remoteLines = (stderr: string) =>
  stderr.split(/[\r\n]+/).flatMap((line) => /^remote: ?(.*\S)/.exec(line)?.[1] ?? []);

/** What the line of the reference says, in what `git push --porcelain` writes: a sign, `<commit>:<reference>` and a summary. */
function lineOf(stdout: Uint8Array, sent: string) {
  const lines = Buffer.from(stdout).toString().split("\n");
  const line = lines.map((each) => each.split("\t")).find((parts) => parts[1] === sent);
  return line && { sign: line[0]!, summary: line.slice(2).join(" ") };
}

/** `reason`: the words of GitHub in the line of the reference. */
function refusalOf(reason: string, remote: readonly string[]): End {
  const path = /workflow `(.+)` without `workflows` permission/.exec(reason)?.[1];
  if (path !== undefined) return { kind: "workflow-refused", path };
  const message = [reason, ...remote].join("\n");
  if (hasMoved.test(message)) return { kind: "moved" };
  const reference = /'(refs\/\S+)' exists; cannot create /.exec(message)?.[1];
  if (reference !== undefined) return { kind: "name-taken", reference };
  return reason === "refname conflict"
    ? { kind: "name-taken", reference: null }
    : { kind: "refused", message };
}

/** What became of the only reference that it sent. Without the line of it, only a refusal before the sending is sure. */
export function endOfPush(outcome: Outcome, sent: string): End {
  if (outcome.kind !== "exited") return { kind: "uncertain", message: null };
  const remote = remoteLines(outcome.stderr);
  const written = remote.join("\n");
  const uncertain = { kind: "uncertain", message: written || null } as const;
  const line = lineOf(outcome.stdout, sent);
  if (line === undefined)
    return wasDenied.test(outcome.stderr)
      ? { kind: "refused", message: written || "HTTP 403" }
      : uncertain;
  if (accepted.has(line.sign)) return { kind: "confirmed" };
  if (line.summary === "[rejected] (stale info)") return { kind: "moved" };
  const reason = /^\[remote rejected\] \((.*)\)$/.exec(line.summary)?.[1];
  // Any other word is of this `git`, and does not say what GitHub did.
  return reason === undefined ? uncertain : refusalOf(reason, remote);
}
