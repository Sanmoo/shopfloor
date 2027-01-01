import { type Refusal, type Trouble, troubled, type Try } from "./trouble.ts";

/** `number` and `node` never change; `name`, `owner/name`, may. */
export type Repository = {
  readonly number: number;
  readonly node: string;
  readonly name: string;
  readonly hasIssues: boolean;
};

/** What the Definition says of a source. `repository`: `owner/name`, as the team wrote it. */
export type Declared = {
  readonly name: string;
  readonly repository: string;
  readonly label: string;
};

export type Source = {
  /** In the applied Definition. null: it left, and still has a ticket with an open unit. */
  readonly name: string | null;
  readonly declared: string;
  readonly label: string;
  /** null: nobody found it yet. */
  readonly found: Repository | null;
  /** Whether the name has to be read, and not the identity: the Definition changed after the last time. */
  readonly isToFind: boolean;
  readonly trouble: Trouble | null;
};

/** What the team calls it: after it left the Definition, by the repository. */
export const nameOf = ({ name, found, declared }: Source): string =>
  name ?? found?.name ?? declared;

export const isOf = ({ found }: Source, repository: number): boolean =>
  found?.number === repository;

const isSameName = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

/** The sources of another version of the Definition, and the ones that are not in it any more. */
export function adopted(sources: readonly Source[], declared: readonly Declared[]): Source[] {
  const current = declared.map(({ name, repository, label }): Source => {
    const known = sources.find((source) => isSameName(source.declared, repository));
    const found = known?.found ?? null;
    return { name, declared: repository, label, found, isToFind: true, trouble: null };
  });
  const left = sources.filter(
    ({ found }) => found && !current.some((source) => isOf(source, found.number)),
  );
  return [...current, ...left.map((source) => ({ ...source, name: null, isToFind: false }))];
}

const nothingCame: Refusal = { kind: "failed", notBefore: null };

/**
 * After a reading. `came`: null when nothing came in its place, and undefined when nobody knows. `trouble`: how what was asked with it
 * failed. Another repository may have taken the name: the one of before becomes a source that left.
 */
export function settled(
  source: Source,
  came: Repository | null | undefined,
  { trouble, attempt }: { readonly trouble: Trouble | null; readonly attempt: Try },
): Source[] {
  const ofItself = came === null ? troubled(source.trouble, nothingCame, attempt) : null;
  const next = { ...source, trouble: trouble ?? ofItself };
  if (!came) return [next];
  const read = { ...next, found: came, isToFind: false };
  if (source.found === null || isOf(source, came.number)) return [read];
  return [read, { ...read, name: null, found: source.found, trouble: null }];
}

/** Without the ones that left and have no ticket. `repositories`: the ones of the observed tickets. */
export const inUse = (
  sources: readonly Source[],
  repositories: ReadonlySet<number>,
): readonly Source[] =>
  sources.filter(({ name, found }) => {
    if (name !== null || found === null) return true;
    const isBack = sources.some((other) => other.name !== null && isOf(other, found.number));
    return !isBack && repositories.has(found.number);
  });

export const areSame = (some: readonly Source[], others: readonly Source[]): boolean => {
  const contentOf = (sources: readonly Source[]) =>
    JSON.stringify(
      sources.map(({ name, declared, label, isToFind, found, trouble }) => [
        [name, declared, label, isToFind],
        found && [found.number, found.node, found.name, found.hasIssues],
        trouble && [trouble.failures, trouble.retryAt, trouble.isLimited],
      ]),
    );
  return contentOf(some) === contentOf(others);
};

export const sourceOf = (sources: readonly Source[], repository: number): Source | undefined =>
  sources.find((source) => isOf(source, repository));

/** The admission label of a repository, or null if it is of no source of the Definition. */
export function labelOf(sources: readonly Source[], repository: number): string | null {
  const source = sourceOf(sources, repository);
  return source === undefined || source.name === null ? null : source.label;
}
