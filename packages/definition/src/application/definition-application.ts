import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { ReservedReferences } from "@factory/administration/api/reserved-references";
import type { TrustSource } from "@factory/administration/api/trust-source";
import type { DefinitionApplication } from "../api/definition-application.ts";
import { versionOf } from "../domain/version.ts";
import type { createCandidates } from "./candidate.ts";
import type { KeptVersions } from "./kept-versions.ts";
import type { InstallationRepository } from "./ports.ts";

/** An act has 2 minutes, and the other modules answer 10 s before the end of them. */
const validationSeconds = 110;

const isCommit = (text: string) => /^[0-9a-f]{40}$/.test(text);

export function createDefinitionApplication(deps: {
  readonly candidates: ReturnType<typeof createCandidates>;
  readonly keptVersions: Pick<KeptVersions, "load">;
  readonly installation: InstallationRepository;
  readonly operatingCondition: OperatingCondition;
  readonly trustSource: TrustSource;
  readonly reservedReferences: ReservedReferences;
  readonly now: () => string;
  /** Milliseconds that never jump. */
  readonly elapsed: () => number;
}): DefinitionApplication {
  const { candidates, installation } = deps;

  /** null: nobody applied one yet. */
  async function readConfiguration() {
    const trust = await deps.trustSource.current();
    const reserved = await deps.reservedReferences.current();
    if (trust.kind === "not-configured" || reserved.kind === "not-configured") return null;
    const { source, branch } = trust;
    return { source, branch, references: reserved.references };
  }

  /** What both acts read before they look for the commit. The time of the act runs from here. */
  async function begin(act: "observe" | "apply-definition") {
    const condition = await deps.operatingCondition.check({ act });
    if (condition.kind === "withheld") return { kind: "not-now" } as const;
    const startedAt = deps.elapsed();
    const deadline = Temporal.Instant.from(deps.now()).add({ seconds: validationSeconds });
    const configuration = await readConfiguration();
    if (configuration === null) return { kind: "no-configuration" } as const;
    const base = installation.find().applied?.version ?? null;
    return {
      kind: "begun",
      configuration,
      base,
      search: { source: configuration.source, startedAt },
      given: {
        references: configuration.references,
        applied: (base && (await deps.keptVersions.load(base))) ?? null,
        deadlineAt: deadline.toString({ fractionalSecondDigits: 3 }),
      },
    } as const;
  }

  return {
    async check({ commit: asked }) {
      if (asked !== null && !isCommit(asked)) return { kind: "incomplete-commit" };
      const begun = await begin("observe");
      if (begun.kind !== "begun") return begun;
      const { configuration, base, search, given } = begun;

      let commit = asked;
      if (commit === null) {
        const tip = await candidates.tip({ ...search, branch: configuration.branch });
        if (tip.kind === "not-read") {
          const diagnostics = [tip.problem];
          return {
            kind: "inconclusive",
            commit,
            base,
            changes: null,
            diagnostics,
            repaired: false,
          };
        }
        commit = tip.commit;
      }
      const { kind, ...judged } = await candidates.judge({ ...search, commit }, given);
      const checked = { commit, base, ...judged };
      if (kind !== "refused") return { kind, ...checked };
      return { kind, version: versionOf(search.source, commit), ...checked };
    },
  };
}
