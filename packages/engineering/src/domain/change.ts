import type { Fact, Listed } from "./fact.ts";
import type { RepositoryIdentity } from "./repository.ts";

/** What the unit takes from its target. */
export type Target = {
  /** `owner/name`, as the team wrote it. */
  readonly repository: string;
  readonly base: string;
  readonly branchPrefix: string;
  readonly openPullRequestAs: "draft" | "ready";
  readonly environment:
    | { readonly from: "target" }
    | { readonly from: "definition"; readonly name: string };
};

/** What identifies a repeated request. */
export type Registration = {
  readonly definition: string;
  readonly target: string;
  readonly ticketSlug: string;
  readonly footer: string;
};

/** A commit that an occurrence left, and that the Installation keeps. */
export type Point = {
  readonly commit: string;
  /** The Factory made it, with work that was not committed. */
  readonly isEmergency: boolean;
  /** Why no sandbox ever gets it. null: it is good. */
  readonly refusal: "content-changed" | "unrelated-history" | null;
};
/** `subject`: the first line of the message, up to 200 characters. */
export type Commit = { readonly commit: string; readonly subject: string };
/** What the Installation does not have of the work in a sandbox. */
export type Unsaved = {
  readonly commits: readonly Commit[];
  /** There may be more, and nobody knows what. */
  readonly isDataMissing: boolean;
  readonly hasStash: boolean;
  /** The folders of the Git repositories that were inside the code. */
  readonly nested: Listed;
};
/** What a sandbox took with it, or what the team gave up. `at`: when it was recorded. */
export type Loss = Unsaved & {
  readonly sandbox: string;
  readonly at: string;
  readonly isDiscarded: boolean;
};

/** What the last look at a sandbox showed, while something of it is only there. */
export type Look = {
  readonly sandbox: string;
  /** null: it was not at a commit. */
  readonly head: string | null;
  /** The tip of the branch of the Work. null: the branch was gone. */
  readonly branch: string | null;
  /** What the Factory committed there of the files that were in no commit. */
  readonly emergency: string | null;
  /** Without the one of the Factory, from the newest to the oldest. */
  readonly commits: readonly Commit[];
  /** There were more commits than these. */
  readonly isCut: boolean;
  /** There were files in no commit, or nobody looked for them. */
  readonly hasFiles: boolean;
  readonly hasStash: boolean;
  readonly nested: Listed;
  /** Nobody works there since. */
  readonly isLast: boolean;
};
/** A failure to save the work of a sandbox, until the work is saved or lost. At most one is open in each sandbox. */
export type Episode = Omit<Unsaved, "commits"> & {
  readonly id: string;
  readonly sandbox: string;
  readonly isOpen: boolean;
  readonly openedAt: string;
  /** When the last try to save it ended. */
  readonly lastTriedAt: string;
  readonly cause: Fact;
  readonly atRisk: readonly Commit[];
  /** The agent goes on there: nobody may give up what it is still doing. */
  readonly isActive: boolean;
  /** The act of the team that gave the work up. */
  readonly discardedBy: string | null;
  /** The command of the team that asked for one more try, until it ends. */
  readonly askedBy: string | null;
};
/** What Resources still has to be told about a sandbox. After `release`, the sandbox may end. */
export type Debt = { readonly sandbox: string } & (
  | { readonly act: "openEpisode" | "closeEpisode"; readonly episode: string }
  | { readonly act: "release" }
);
export type OccurrenceId = { readonly run: string; readonly position: string };
/** An occurrence that was prepared. */
export type Occurrence = OccurrenceId & {
  /** Until another one begins. A delivery that is accepted does not end it: Execution may still return it to the agent. */
  readonly isOpen: boolean;
  readonly mayModify: boolean;
  /** Where it began: the current version of then or, without one, where the unit starts. */
  readonly entry: string;
  /** From the oldest to the newest. */
  readonly points: readonly Point[];
  readonly losses: readonly Loss[];
};
/** What the sandbox got for an occurrence, and what the agent has to know about it. */
export type Delivery = { readonly commit: string; readonly recovery: readonly Fact[] };
/** `filling`: `command` puts the code there, and may still be running. Nobody works in it yet. */
export type SandboxCode = { readonly sandbox: string } & (
  | { readonly kind: "filling"; readonly command: string }
  | ({
      readonly kind: "prepared";
      /** The last delivery that was checked there was accepted. The agent may have gone back to work, and only Execution knows. */
      readonly isAccepted: boolean;
    } & OccurrenceId &
      Delivery)
);

/** What became of the work of a sandbox. In the third one, there is a loss with what is known of it. */
export type Outcome = "preserved" | "nothing-to-preserve" | "loss-recorded";
/** A sandbox where nothing else runs, and whose work has an outcome. */
export type Left = {
  readonly sandbox: string;
  readonly outcome: Outcome;
  /** false: it is what is known here. Execution, which knows whether an agent worked there, did not ask yet. */
  readonly isFinal: boolean;
};

/** What is above `identity` never changes. */
export type Change = Omit<Target, "branchPrefix"> & {
  readonly asked: Registration;
  readonly branch: string;
  /** null: nobody read the repository on GitHub yet. */
  readonly identity: RepositoryIdentity | null;
  /** Of the target, where the unit starts. null: its code was not in a sandbox yet. */
  readonly startCommit: string | null;
  /** The promoted ones, from the first to the current. */
  readonly versions: readonly { readonly tip: string; readonly promotedAt: string }[];
  /** Commits that are kept, and are not in the versions nor in the points of an open occurrence. */
  readonly loose: readonly string[];
  readonly occurrences: readonly Occurrence[];
  readonly sandboxes: readonly SandboxCode[];
  readonly left: readonly Left[];
  /** At most one of each sandbox. */
  readonly looks: readonly Look[];
  /** From the oldest to the newest. */
  readonly episodes: readonly Episode[];
  /** In the order that they are paid. */
  readonly debts: readonly Debt[];
  /** The runs that are over. */
  readonly overRuns: readonly string[];
  /** null: the unit did not end. */
  readonly endedAt: string | null;
};

const nameRule = "só pode ter letras sem acento, dígitos e `-`";

function problemOf(unit: string, ticketSlug: string): string | undefined {
  if (!/^[A-Za-z0-9-]+$/.test(ticketSlug)) return `\`ticketSlug\` ${nameRule}: "${ticketSlug}"`;
  if (!/^[A-Za-z0-9-]{8,}$/.test(unit)) {
    return `\`unit\` ${nameRule}, e pelo menos 8 caracteres: "${unit}"`;
  }
  return undefined;
}

/** `target`: undefined when the version does not have the one that was asked for. */
export function newChange(
  unit: string,
  asked: Registration,
  target: Target | undefined,
):
  | { readonly kind: "new"; readonly change: Change }
  | { readonly kind: "invalid"; readonly reason: string } {
  const reason = problemOf(unit, asked.ticketSlug);
  if (reason !== undefined) return { kind: "invalid", reason };
  if (target === undefined) {
    return {
      kind: "invalid",
      reason: `a versão da Definição não tem o alvo "${asked.target}"`,
    };
  }
  const { repository, base, branchPrefix, openPullRequestAs, environment } = target;
  const branch = `${branchPrefix}${asked.ticketSlug}-${unit.slice(0, 8)}`;
  return {
    kind: "new",
    change: {
      asked,
      repository,
      base,
      branch,
      openPullRequestAs,
      environment,
      identity: null,
      startCommit: null,
      versions: [],
      loose: [],
      occurrences: [],
      sandboxes: [],
      left: [],
      looks: [],
      episodes: [],
      debts: [],
      overRuns: [],
      endedAt: null,
    },
  };
}

/** Whether something of the unit exists only in the Installation. */
export const isWorkKept = ({ versions, loose, occurrences }: Change): boolean =>
  versions.length + loose.length + occurrences.flatMap(({ points }) => points).length > 0;

export const isRepeated = ({ asked }: Change, again: Registration): boolean =>
  asked.definition === again.definition &&
  asked.target === again.target &&
  asked.ticketSlug === again.ticketSlug &&
  asked.footer === again.footer;

export const identified = (change: Change, identity: RepositoryIdentity): Change => ({
  ...change,
  identity,
});

export const ended = (change: Change, at: string): Change => ({
  ...change,
  endedAt: change.endedAt ?? at,
});
