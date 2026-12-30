const hidden = "[secret]";
/** Tokens of one kind begin alike, as `github_pat_` does, and a good text may have that start before `...`. */
const startLength = 16;
/** Pi and Node cut failures, and Pi cuts what a server says of itself. There, less than that is already the token. */
const cutStartLength = 8;
/** Node closes the quotes first. */
const cut = /("?(?:\.\.\.|…))/;

/** The same value, with other texts. `isCut`: Pi or Node may have cut it before. */
export type Hide = <Value>(value: Value, isCut?: boolean) => Value;

/** Puts `[secret]` in the place of each token, wherever it is in a value, and of its start before a cut. */
export function hideTokens(tokens: readonly string[]): Hide {
  const inText = (text: string, isCut: boolean) =>
    tokens.reduce((left, token) => {
      const start = token.slice(0, isCut ? cutStartLength : startLength);
      const parts = left.replaceAll(token, hidden).split(cut);
      const last = parts.pop();
      return [...parts.map((part) => withoutStart(part, token, start)), last].join("");
    }, text);
  const hide = (value: unknown, isCut = false): unknown => {
    if (typeof value === "string") return inText(value, isCut);
    if (Array.isArray(value)) return value.map((item) => hide(item, isCut));
    if (typeof value !== "object" || value === null) return value;
    return Object.fromEntries(
      Object.entries(value).map(([name, field]) => [inText(name, isCut), hide(field, isCut)]),
    );
  };
  return hide as Hide;
}

/** `text` ends where it was cut. `start`: the least of the token that counts. */
function withoutStart(text: string, token: string, start: string): string {
  let at = text.indexOf(start);
  while (at >= 0 && !token.startsWith(text.slice(at))) at = text.indexOf(start, at + 1);
  return at < 0 ? text : text.slice(0, at) + hidden;
}
