import type { DefinitionVersion } from "../../src/api/types.ts";
import type {
  Answer,
  Conflict,
  InstallationRepository,
  Receipt,
  TechnicalRecords,
  VersionRepository,
} from "../../src/application/ports.ts";
import type { Application, SourceReading } from "../../src/domain/installation.ts";
import type { KeptVersion } from "../../src/domain/version.ts";
import { reach, type Writes } from "./writes.ts";

/** `kept`: what a small database would have. */
export function versionsInMemory(
  kept: Map<DefinitionVersion, KeptVersion>,
  writes: Writes,
): VersionRepository {
  return {
    find(version) {
      reach(writes);
      return kept.get(version);
    },
    create(version) {
      reach(writes);
      if (kept.has(version.version)) throw new Error(`${version.version} already exists`);
      kept.set(version.version, version);
      writes.done += 1;
    },
    digests() {
      reach(writes);
      return new Set([...kept.values()].flatMap(({ files }) => files.map(({ digest }) => digest)));
    },
  };
}

/** `applications`: the history, from the oldest. `receipts`: by the identity of the command. */
export type KeptInstallation = {
  applications: readonly Application[];
  source: SourceReading | null;
  readonly receipts: Map<string, { readonly input: string; readonly answer: Answer }>;
};

export function installationInMemory(
  state: KeptInstallation,
  writes: Writes,
): { readonly installation: InstallationRepository; readonly records: TechnicalRecords } {
  const current = () => {
    const version = state.applications.at(-1)?.version;
    return {
      applied: version ? { version, commit: version.slice(-40) } : null,
      applications: state.applications.length,
      source: state.source,
    };
  };
  function received<A extends Answer>({ id, input }: Receipt): A | Conflict | undefined {
    reach(writes);
    const known = state.receipts.get(id);
    if (known === undefined) return undefined;
    return known.input === JSON.stringify(input) ? (known.answer as A) : { kind: "conflict" };
  }
  function commit<A extends Answer>(receipt: Receipt, work: () => A): A | Conflict {
    const known = received<A>(receipt);
    if (known) return known;
    const answer = work();
    state.receipts.set(receipt.id, { input: JSON.stringify(receipt.input), answer });
    writes.done += 1;
    return answer;
  }
  return {
    installation: {
      find() {
        reach(writes);
        return current();
      },
      history(limit) {
        reach(writes);
        return state.applications.toReversed().slice(0, limit);
      },
      update: (decide, receipt) =>
        commit(receipt, () => {
          const { application, answer } = decide(current());
          state.applications = [...state.applications, application];
          return answer;
        }),
      observe(decide) {
        reach(writes);
        state.source = decide(current());
        writes.done += 1;
      },
    },
    records: { received, keep: (receipt, answer) => commit(receipt, () => answer) },
  };
}
