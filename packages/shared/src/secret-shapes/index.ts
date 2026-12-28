// A JSON inside a text brings a line break as `\n`, whose `n` is not of the word that comes after it.
const wordStart = String.raw`(?:(?<![A-Za-z0-9_-])|(?<=\\(?:[bfnrtv]|x[0-9A-Fa-f]{2}|u[0-9A-Fa-f]{4})))`;

const whole = [
  // The token of a GitHub App carries a JWT.
  /gh[pousr]_[A-Za-z0-9._-]{36,}/,
  /github_pat_[A-Za-z0-9_]{50,}/,
  /(AKIA|ASIA)[0-9A-Z]{16}/,
  /-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY-----/,
  /xox[abprs]-[A-Za-z0-9-]{10,}/,
  new RegExp(`${wordStart}sk-ant-[A-Za-z0-9_-]{20,}`),
  new RegExp(`${wordStart}sk-(proj-)?[A-Za-z0-9_-]{40,}`),
  /AIza[0-9A-Za-z_-]{35}/,
  /glpat-[A-Za-z0-9_-]{20,}/,
  /npm_[A-Za-z0-9]{36}/,
  new RegExp(`${wordStart}ATATT[A-Za-z0-9_=-]{20,}`),
  new RegExp(`${wordStart}oc_sk_[A-Za-z0-9_-]{20,}`),
];
const beginning = new RegExp(`gh[pousr]_|github_pat_|${wordStart}sk-|ATATT|oc_sk_`);

// A text may be cut: without its end, the block goes to the end of the text.
const privateKeyBlock =
  /-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY-----[^]*?(-----END ([A-Z0-9]+ )*PRIVATE KEY-----|$)/;
const masked = new RegExp(
  [
    privateKeyBlock.source,
    `(${beginning.source})[A-Za-z0-9._=-]*`,
    ...whole.map((shape) => shape.source),
  ].join("|"),
  "g",
);

/** A whole credential. For material of an agent. */
export function containsSecret(text: string): boolean {
  return whole.some((shape) => shape.test(text));
}

/** Besides that, only the beginning of one. For values that the team writes in files of its own. */
export function resemblesSecret(text: string): boolean {
  return beginning.test(text) || containsSecret(text);
}

/** Both, and a whole private key block, replaced by `[secret]`. For the log and for the text of an error. */
export function maskSecrets(text: string): string {
  return text.replace(masked, "[secret]");
}
