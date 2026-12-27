const whole = [
  /gh[pousr]_[A-Za-z0-9]{36,}/,
  /github_pat_[A-Za-z0-9_]{50,}/,
  /(AKIA|ASIA)[0-9A-Z]{16}/,
  /-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY-----/,
  /xox[abprs]-[A-Za-z0-9-]{10,}/,
  /(?<![A-Za-z0-9_-])sk-ant-[A-Za-z0-9_-]{20,}/,
  /(?<![A-Za-z0-9_-])sk-(proj-)?[A-Za-z0-9_-]{40,}/,
  /AIza[0-9A-Za-z_-]{35}/,
  /glpat-[A-Za-z0-9_-]{20,}/,
  /npm_[A-Za-z0-9]{36}/,
  /(?<![A-Za-z0-9_-])ATATT[A-Za-z0-9_=-]{20,}/,
  /(?<![A-Za-z0-9_-])oc_sk_[A-Za-z0-9_-]{20,}/,
];
const beginning = /gh[pousr]_|github_pat_|(?<![A-Za-z0-9_-])sk-|ATATT|oc_sk_/;

// A text may be cut: without its end, the block goes to the end of the text.
const privateKeyBlock =
  /-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY-----[^]*?(-----END ([A-Z0-9]+ )*PRIVATE KEY-----|$)/;
const masked = new RegExp(
  [
    privateKeyBlock.source,
    `(${beginning.source})[A-Za-z0-9_=-]*`,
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
