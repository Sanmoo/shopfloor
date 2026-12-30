import type { Cycle } from "../domain/cycle.ts";
import { isOf, type Repository, settled, type Source } from "../domain/source.ts";
import type { Ticket } from "../domain/ticket/ticket.ts";
import { isDue, type Trouble, troubled, type Try, worst } from "../domain/trouble.ts";
import type { Batch, Tracker } from "./ports.ts";

export type Known = { readonly id: string; readonly ticket: Ticket };
/** What is asked together: when a part of it fails, so does the group. */
export type Group = { readonly sources: readonly Source[]; readonly known: readonly Known[] };
/** `createdAt`: by the node, of the issues that it discovered. */
export type ReadGroup = Group & {
  readonly batch: Batch;
  readonly createdAt: ReadonlyMap<string, string>;
};

/** `shared`: the sources without trouble. `alone`: the ones in trouble whose time has come. */
type Divided<One> = { readonly shared: readonly One[]; readonly alone: readonly One[] };

/** The ones without trouble go in one group; or each in its own, in the first try after a failure, to find which ones break the others. */
export function divide(
  sources: readonly Source[],
  observed: readonly Known[],
  before: Cycle,
  startedAt: string,
): Divided<Group> {
  // What is gone does not come back.
  const known = observed.filter(({ ticket }) => ticket.observation.item.kind === "found");
  const groupOf = (some: readonly Source[]): Group => ({
    sources: some,
    known: known.filter(({ ticket }) => some.some((source) => isOf(source, ticket.source))),
  });
  const sound = sources.filter(({ trouble }) => trouble === null);
  const parts = before.trouble?.failures === 1 ? sound.map((source) => [source]) : [sound];
  return {
    shared: parts.filter(({ length }) => length > 0).map(groupOf),
    alone: sources
      .filter(({ trouble }) => trouble && isDue(trouble, startedAt, before.startedAt))
      .map((source) => groupOf([source])),
  };
}

const requestOf = ({ name, declared, label, found, isToFind }: Source, canDiscover: boolean) => ({
  repository: declared,
  node: isToFind ? null : found!.node,
  label: canDiscover && name !== null ? label : null,
});

/** The group, and then the tickets that it discovered. */
export async function readGroup(
  tracker: Tracker,
  group: Group,
  how: {
    /** There is a Definition. */
    readonly canDiscover: boolean;
    /** To spare the quota, only the observed tickets are read. */
    readonly isSuspended: boolean;
    readonly signal: AbortSignal;
  },
): Promise<ReadGroup> {
  const { canDiscover, isSuspended, signal } = how;
  const nodes = group.known.map(({ ticket }) => ticket.node);
  const first = await tracker.readBatch({
    purpose: "periodic",
    sources: isSuspended ? [] : group.sources.map((source) => requestOf(source, canDiscover)),
    nodes,
    signal,
  });
  const createdAt = new Map(
    first.sources
      .flatMap((source) => source?.issues ?? [])
      .filter(({ node }) => !nodes.includes(node))
      .map((issue) => [issue.node, issue.createdAt]),
  );
  if (createdAt.size === 0) return { ...group, batch: first, createdAt };
  const second = await tracker.readBatch({
    purpose: "periodic",
    sources: [],
    nodes: [...createdAt.keys()],
    signal,
  });
  return {
    ...group,
    createdAt,
    batch: {
      sources: first.sources,
      refusal: first.refusal ?? second.refusal,
      items: [...first.items, ...second.items],
      isQuotaLow: second.isQuotaLow ?? first.isQuotaLow,
    },
  };
}

/** null: GitHub does not have it, or does not show it. undefined: nobody knows, or nobody asked. */
function cameOf({ sources, refusal }: Batch, index: number): Repository | null | undefined {
  const came = sources[index];
  if (came) return came.repository;
  return refusal ? undefined : came;
}

/** What each source is after the reading, and how all that went together failed, if none of its groups came whole. */
export function settleAll(
  sources: readonly Source[],
  { shared, alone }: Divided<ReadGroup>,
  before: Trouble | null,
  attempt: Try,
): { readonly sources: readonly Source[]; readonly trouble: Trouble | null } {
  const refusals = shared.flatMap(({ batch }) => batch.refusal ?? []);
  const isWhole = refusals.length > 0 && refusals.length === shared.length;
  const after = new Map<Source, readonly Source[]>();
  for (const { sources: some, batch } of [...shared, ...alone])
    for (const [index, source] of some.entries()) {
      const { refusal } = batch;
      const isOfAll = isWhole && source.trouble === null;
      const trouble =
        refusal && !isOfAll ? troubled(source.trouble ?? before, refusal, attempt) : null;
      after.set(source, settled(source, cameOf(batch, index), { trouble, attempt }));
    }
  return {
    sources: sources.flatMap((source) => after.get(source) ?? [source]),
    trouble: isWhole ? troubled(before, worst(refusals), attempt) : null,
  };
}
