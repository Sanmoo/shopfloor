import type { DefinitionContent } from "@factory/definition/api/definition-content";
import { adopted, type Declared, inUse, labelOf, type Source } from "../domain/source.ts";
import { leftOut } from "../domain/ticket/ticket.ts";
import type { CycleRecords, TicketRepository } from "./ports.ts";

export type Definition = { readonly version: string; readonly sources: readonly Declared[] };

/** The applied one. null: none is, or its copy is damaged. */
export async function readDefinition(content: DefinitionContent): Promise<Definition | null> {
  const applied = await content.applied();
  if (applied.kind === "nothing-applied") return null;
  const { version } = applied;
  const kept = await content.read({ version });
  if (kept.kind === "unreadable") return null;
  const { sources, targets } = kept.definition;
  return {
    version,
    sources: Object.entries(sources).map(([name, { target, admissionLabel: label }]) => ({
      name,
      repository: targets[target]!.repository,
      label,
    })),
  };
}

/** The sources to read. `seen`: the version of the last cycle. A ticket without an open unit is not observed after its source leaves. */
export function currentSources(
  { tickets, records }: { readonly tickets: TicketRepository; readonly records: CycleRecords },
  definition: Definition | null,
  seen: string | null,
): readonly Source[] {
  const kept = records.sources();
  const isAnother = definition !== null && definition.version !== seen;
  const sources = isAnother ? adopted(kept, definition.sources) : kept;
  for (const { id, ticket } of tickets.observed())
    if (ticket.open === null && labelOf(sources, ticket.source) === null)
      tickets.update(id, leftOut);
  return inUse(sources, new Set(tickets.observed().map(({ ticket }) => ticket.source)));
}
