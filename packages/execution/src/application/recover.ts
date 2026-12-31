import type { KeptSession } from "../domain/invocation.ts";
import type { Run } from "../domain/run.ts";
import type { AgentFolders, RunRepository, SessionStore } from "./ports.ts";

/** The ones that the Factory keeps of the run. */
export const sessionsOf = ({ occurrences, invocations }: Run): readonly KeptSession[] => [
  ...occurrences.flatMap(({ session }) => session ?? []),
  ...invocations.flatMap(({ delegations }) => delegations.flatMap(({ session }) => session ?? [])),
];

/** Erases what a fall left. The folder of an invocation that did not end stays: its session is still to be kept. */
export async function recover({
  runs,
  sessions,
  folders,
}: {
  readonly runs: RunRepository;
  readonly sessions: SessionStore;
  readonly folders: AgentFolders;
}): Promise<void> {
  const found = runs.all();
  const read = found.flatMap((each) => ("run" in each ? [each] : []));
  const invocations = read.flatMap(({ run }) => run.invocations);
  await folders.clean({
    invocations: new Set(invocations.filter(({ endedAt }) => endedAt !== null).map(({ id }) => id)),
    runs: new Set(read.filter(({ run }) => run.outcome !== null).map(({ id }) => id)),
  });
  // A session that only a damaged record cites would look like one that nobody cites.
  if (read.length === found.length) {
    const cited = read.flatMap(({ run }) => sessionsOf(run));
    await sessions.keepOnly(new Set(cited.map(({ digest }) => digest)));
  }
}
