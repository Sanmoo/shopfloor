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

/** Only the last three change, once each. */
export type Change = Omit<Target, "branchPrefix"> & {
  readonly asked: Registration;
  readonly branch: string;
  /** null: nobody read the repository on GitHub yet. */
  readonly identity: RepositoryIdentity | null;
  /** Of the target, where the unit starts. null: its code was not in a sandbox yet. */
  readonly startCommit: string | null;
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
      endedAt: null,
    },
  };
}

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
