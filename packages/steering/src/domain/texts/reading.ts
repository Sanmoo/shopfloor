import { mostQuestions } from "../readings.ts";
import { charactersOf } from "./parts.ts";

/** In characters. */
const pageSize = 20_000;

/** Why an agent gets no text. In English, as everything that the Factory says to an agent. `source`: `owner/name`. */
export const problemTexts = ({ reference, source }: { reference: string; source: string }) => ({
  "invalid-reference": "invalid-reference: use #12, owner/name#12 or the URL of the item.",
  "outside-source": `outside-source: only items of ${source} can be read.`,
  "not-an-issue": `not-an-issue: ${reference} is a pull request.`,
  "not-found": `not-found: ${reference} does not exist, or the factory cannot see it.`,
  "read-limit": `read-limit: this activity already asked the tracker ${mostQuestions} times. Items already read are still available.`,
  unavailable: "unavailable: the tracker could not be read now. Go on, and try again later.",
});
export type Problem = keyof ReturnType<typeof problemTexts>;

type Said = { readonly kind: "answered" | "tool-error"; readonly text: string };

/** `text`: never empty. */
export function pageOf(text: string, offset: number): Said {
  const characters = charactersOf(text);
  const { length } = characters;
  if (offset >= length)
    return { kind: "tool-error", text: `invalid-offset: the text has ${length} characters.` };
  const end = offset + pageSize;
  const page = characters.slice(offset, end).join("");
  // In the middle of a line that is quoted, whoever reads only this page has to know that it is.
  const line = characters.lastIndexOf("\n", offset - 1) + 1;
  const mark = offset > line && characters[line] === ">" ? "> " : "";
  const rest =
    end < length
      ? `[characters ${offset} to ${end} of ${length}; call readTracker again with offset ${end}]`
      : `[end: ${length} characters]`;
  return { kind: "answered", text: `${mark}${page}\n${rest}` };
}
