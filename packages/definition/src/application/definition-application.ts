import type { ConfigurationHold } from "@factory/administration/api/configuration-hold";
import type { Epoch } from "@factory/administration/api/epoch";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { ReservedReferences } from "@factory/administration/api/reserved-references";
import type { TrustSource } from "@factory/administration/api/trust-source";
import type { DefinitionApplication } from "../api/definition-application.ts";
import type { LiveBindings } from "../api/live-bindings.ts";
import { applicationAfter } from "../domain/installation.ts";
import { causeBetween, type Seen } from "../domain/promotion.ts";
import { versionOf } from "../domain/version.ts";
import type { createCandidates } from "./candidate.ts";
import type { KeptVersions } from "./kept-versions.ts";
import type { InstallationRepository, TechnicalRecords } from "./ports.ts";

type Applied = Awaited<ReturnType<DefinitionApplication["apply"]>>;

/** An act has 2 minutes, and the other modules answer 10 s before the end of them. */
const validationSeconds = 110;

const isCommit = (text: string) => /^[0-9a-f]{40}$/.test(text);

export function createDefinitionApplication(deps: {
  readonly candidates: ReturnType<typeof createCandidates>;
  readonly keptVersions: Pick<KeptVersions, "load">;
  readonly installation: InstallationRepository;
  readonly records: TechnicalRecords;
  readonly epoch: Epoch;
  readonly operatingCondition: OperatingCondition;
  readonly trustSource: TrustSource;
  readonly reservedReferences: ReservedReferences;
  /** By the name of the module. */
  readonly liveBindings: Readonly<Record<string, LiveBindings>>;
  /** The mutex of the Configuration, which is taken first. */
  readonly configurationHold: ConfigurationHold;
  /** The mutex of the applied version. */
  readonly whileUnchanged: <T>(work: () => Promise<T>) => Promise<T>;
  readonly now: () => string;
  /** Milliseconds that never jump. */
  readonly elapsed: () => number;
}): DefinitionApplication {
  const { candidates, installation, records, configurationHold, whileUnchanged, now } = deps;

  /** null: nobody applied one yet. */
  async function readConfiguration() {
    const trust = await deps.trustSource.current();
    const reserved = await deps.reservedReferences.current();
    if (trust.kind === "not-configured" || reserved.kind === "not-configured") return null;
    const { revision, source, branch, apply } = trust;
    return { revision, values: { source, branch, apply, references: reserved.references } };
  }

  async function readRevisions() {
    const read = Object.entries(deps.liveBindings).map(
      async ([name, module]) => [name, (await module.current()).revision] as const,
    );
    return Object.fromEntries(await Promise.all(read));
  }

  /** What both acts read before they look for the commit. The time of the act runs from here. */
  async function begin(act: "observe" | "apply-definition") {
    const condition = await deps.operatingCondition.check({ act });
    if (condition.kind === "withheld") return { kind: "not-now" } as const;
    const startedAt = deps.elapsed();
    const deadline = Temporal.Instant.from(now()).add({ seconds: validationSeconds });
    const configuration = (await readConfiguration())?.values;
    if (configuration === undefined) return { kind: "no-configuration" } as const;
    const base = installation.find().applied?.version ?? null;
    return {
      kind: "begun",
      configuration,
      base,
      search: { source: configuration.source, startedAt },
      given: {
        references: configuration.references,
        applied: async () => base && (await deps.keptVersions.load(base)),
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

    async apply({ command: { id, author }, commit }) {
      if (!isCommit(commit)) return { kind: "incomplete-commit" };
      const receipt = { id, at: now(), author, act: "apply", input: { commit } };
      const known = records.received<Applied>(receipt);
      if (known) return known;
      const keep = (answer: Applied) => records.keep(receipt, answer);
      /** For what may be tried again. The same command may have been answered while this one was running. */
      const giveUp = (answer: Applied) => records.received<Applied>(receipt) ?? answer;
      const { epoch } = await deps.epoch.current();
      if (Number.parseInt(id, 10) < epoch) return keep({ kind: "stale-epoch" });

      const begun = await begin("apply-definition");
      if (begun.kind !== "begun") return giveUp(begun);
      const { configuration, base, given } = begun;
      const search = { ...begun.search, commit };
      const version = versionOf(search.source, commit);
      if (version === base) {
        const copy = await candidates.open(search);
        if (copy.kind === "not-read") {
          return giveUp({ kind: "inconclusive", diagnostics: [copy.problem] });
        }
        return keep({ kind: copy.repaired ? "restored" : "nothing-to-apply" });
      }

      let revisions: Seen["revisions"] = {};
      const beforeLiveUses = async () => void (revisions = await readRevisions());
      const judged = await candidates.judge(search, { ...given, beforeLiveUses });
      const { kind, changes, diagnostics } = judged;
      if (kind === "inconclusive") return giveUp({ kind, diagnostics });
      if (kind === "refused") return keep({ kind, version, base, changes, diagnostics });

      const promote = async () => {
        const condition = await deps.operatingCondition.check({ act: "apply-definition" });
        if (condition.kind === "withheld") return giveUp({ kind: "not-now" });
        const current = await readConfiguration();
        const seen = { configuration: current?.values, revisions: await readRevisions() };
        const applied = installation.find().applied?.version ?? null;
        const cause = causeBetween(
          { configuration, revisions, applied: base },
          { ...seen, applied },
        );
        if (cause) return keep({ kind: "superseded", cause });

        // The Configuration is still the one of the validation, and so there is one.
        const act = { version, configurationRevision: current!.revision, author, at: now() };
        const answer: Applied = { kind: "applied", version, base, changes, diagnostics };
        return installation.update(
          (installed) => ({ application: applicationAfter(installed, act), answer }),
          receipt,
        );
      };
      return (await configurationHold.whileUnchanged(() => whileUnchanged(promote))).result;
    },
  };
}
