import { harmless } from "./agent-text.ts";

/** What GitHub takes. */
const longestTitle = 256;

/** What the agent wrote may have grown with what makes it harmless. */
export const titleOf = (title: string): string =>
  harmless(title).slice(0, longestTitle).toWellFormed();

/** Who reads it takes what comes before for what the Factory knows. */
export const notChecked =
  "_Daqui em diante, quem escreve é o agente. A Factory não conferiu o que ele diz._";

/**
 * The description of a pull request. `id`: 12 of `[a-z0-9]`. `reference`: how the ticket is closed, as who registered the unit wrote it. It comes
 * before the text of the agent, which could leave something open, and take it.
 */
export const descriptionOf = (unit: string, id: string, body: string, reference: string): string =>
  [`<!-- factory:pull-request:${id} ${unit} -->`, reference, notChecked, harmless(body)].join(
    "\n\n",
  );
