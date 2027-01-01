/** Invisible, and enough for GitHub not to see a word there. */
const invisible = "\u200B";

/** `@` as it is written, or as HTML. After a letter or a digit, it is of an address of e-mail. */
const mention = /(?<![a-z0-9])@|&(?:#0*64|#x0*40|commat);/gi;
/** What GitHub takes, right before an issue, as an order to close it when the pull request is merged. */
const closingWord = "(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)";
/**
 * One of those words, if an issue comes shortly after it: an address with the longest names that GitHub takes has less than 200. In a
 * description there may be Markdown or HTML between the two, and who silences a word in doubt changes nothing that anybody sees.
 */
const maybeClosing = new RegExp(
  `(?<![a-z0-9])${closingWord}(?![a-z0-9])(?=[^]{0,200}?(?:#[\\dx]|&num;|gh-\\d|/(?:issues|pull)/))`,
  "gi",
);
/**
 * One of those words and its issue, with nothing between them but a colon and the end of a line. A commit is sent back because of it, and so
 * it takes only what surely closes: a word that is only near an issue does not.
 */
const closing = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])${closingWord}(?:[^\S\n]*:|(?=\s))[^\S\n]*(?:\n[^\S\n]*)?` +
    String.raw`(?:(?:[\w-]+/[\w.-]+)?#|gh-|https?://github\.com/[\w-]+/[\w.-]+/(?:issues|pull)/)\d+(?![\p{L}\p{N}_])`,
  "giu",
);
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
  withoutMentions(text.replaceAll(direction, "")).replaceAll(
    maybeClosing,
    (word) => word.slice(0, 1) + invisible + word.slice(1),
  );

/** Each place of the message of a commit that closes an issue, or a pull request, when the commit gets into the main branch. */
export const closingsIn = (message: string): readonly string[] => message.match(closing) ?? [];

/** The fence of a block of code that the line begins. */
const fenceIn = (line: string): string => /^(?:`{3,}(?![^]*`)|~{3,})/.exec(line)?.[0] ?? "";
function isClosedBy(line: string, fence: string): boolean {
  const [, end = ""] = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line) ?? [];
  return end.startsWith(fence);
}
