import type { Applied } from "../api/definition-binding.ts";
import type { DefinitionVersion } from "../api/types.ts";

/** What the Installation has of Definition. `applications`: how many there were. */
export type Installation = { readonly applied: Applied | null; readonly applications: number };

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
