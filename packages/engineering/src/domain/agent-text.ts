/** Invisible, and enough for GitHub not to see a word there. */
const invisible = "\u200B";

/** `@` as it is written, or as HTML. After a letter or a digit, it is of an address of e-mail. */
const mention = /(?<![a-z0-9])@|&(?:#0*64|#x0*40|commat);/gi;
/**
 * After the first letter of a word that closes an issue when the pull request is merged, if an issue comes shortly after it: an address with
 * the longest names that GitHub takes has less than 200.
 */
const closing =
  /(?<=(?<![a-z0-9])[cfr])(?=(?:lose[sd]?|ix(?:e[sd])?|esolve[sd]?)(?![a-z0-9])[^]{0,200}?(?:#[\dx]|&num;|gh-\d|\/(?:issues|pull)\/))/gi;
/** What makes the text after it be read from right to left, also when it is of somebody else. */
const direction = /[\u202A-\u202E\u2066-\u2069]/g;

/** A line where each code begins and ends, and nothing else could change where: no HTML, table, formula or escape. */
const plainLine = /^(?:[^`<|\\$]|(`+)(?!`)[^`|]+\1(?!`))*$/;
const codeOrMention = new RegExp(`\`+[^\`]+\`+|${mention.source}`, "gi");
/** HTML that goes on after an empty line, and a fence that is not at the margin. */
const unclear = /<(?:[!?]|pre|script|style|textarea)|^[\s>*+\-\d.)]*(?:`{3}|~{3})/i;

/**
 * Notifies nobody. GitHub looks for no mention in code, and who copies a command from there needs it as it was written: what is surely code
 * stays as it is. In doubt, it is not code.
 */
function withoutMentions(text: string): string {
  let fence = "";
  let isClear = true;
  /** Of the paragraph. */
  let isPlain = true;
  function isInBlock(line: string): boolean {
    if (fence === "") return (fence = isPlain ? fenceIn(line) : "") !== "";
    if (isClosedBy(line, fence)) fence = "";
    return true;
  }
  function silence(line: string): string {
    if (isInBlock(line)) return line;
    if (/^[ \t]*$/.test(line)) isPlain = true;
    isClear &&= !unclear.test(line);
    isPlain &&= isClear && plainLine.test(line);
    return line.replaceAll(isPlain ? codeOrMention : mention, (found) =>
      found.startsWith("`") ? found : found + invisible,
    );
  }
  return text
    .split(/\r\n?|\n/)
    .map(silence)
    .join("\n");
}

/** What an agent wrote, as it wrote it: it looks the same, but it notifies nobody and closes no issue. */
export const harmless = (text: string): string =>
  withoutMentions(text.replaceAll(direction, "")).replaceAll(closing, invisible);

/** The fence of a block of code that the line begins. */
const fenceIn = (line: string): string => /^(?:`{3,}(?![^]*`)|~{3,})/.exec(line)?.[0] ?? "";
function isClosedBy(line: string, fence: string): boolean {
  const [, end = ""] = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line) ?? [];
  return end.startsWith(fence);
}
