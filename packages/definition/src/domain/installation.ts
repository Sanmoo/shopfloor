import type { Applied } from "../api/definition-binding.ts";
import type { DefinitionVersion } from "../api/types.ts";

/** The last time that the source was read. `source`: as in the Configuration. */
export type SourceReading = {
  readonly source: string;
  readonly triedAt: string;
  /** null: it could not be read. */
  readonly commit: string | null;
  readonly problem: string | null;
  /** The last time that it worked. */
  readonly lastReadAt: string | null;
};

/** What the Installation has of Definition. `applications`: how many there were. */
export type Installation = {
  readonly applied: Applied | null;
  readonly applications: number;
  readonly source: SourceReading | null;
};

/** One line of the history. `previous`: null in the first one. */
export type Application = {
  readonly number: number;
  readonly version: DefinitionVersion;
  readonly previous: DefinitionVersion | null;
  readonly configurationRevision: number;
  readonly author: string;
  readonly at: string;
};

/** The application that follows the ones there were. */
export const applicationAfter = (
  { applied, applications }: Installation,
  act: Omit<Application, "number" | "previous">,
): Application => ({ ...act, number: applications + 1, previous: applied?.version ?? null });

/** A reading that fails keeps when the same source was last read. */
export function readingAfter(
  { source: last }: Installation,
  reading: Omit<SourceReading, "lastReadAt">,
): SourceReading {
  if (reading.problem === null) return { ...reading, lastReadAt: reading.triedAt };
  return { ...reading, lastReadAt: last?.source === reading.source ? last.lastReadAt : null };
}
