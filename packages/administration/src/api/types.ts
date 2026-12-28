/** `id`: '<epoch>-<UUID>', made by the CLI. `author`: the user of the operating system that ran it. No person is inferred. */
export type Command = { readonly id: string; readonly author: string };
/** Every act that receives a `command` also answers these. `conflict`: the identity was used by another act.
 *  `stale-epoch`: the identity is of an Epoch before the current one, and nobody knew it. In both, nothing changed. */
export type NotApplied = { readonly kind: "conflict" } | { readonly kind: "stale-epoch" };
/** No revision yet: the team never applied a Configuration. */
export type NotConfigured = { readonly kind: "not-configured" };
/** Something that is missing. `action`: what the team can do about it. */
export type Item = { readonly subject: string; readonly cause: string; readonly action: string };
/** What is wrong in `config.yaml`. `path`: the field. null: it has none. `line`: only in `invalid-yaml`, which has no `path`. Never repeats a credential. */
export type Problem = {
  readonly code: string;
  readonly path: string | null;
  readonly line: number | null;
  readonly message: string;
  readonly fix: string;
  readonly affected: readonly string[];
};
/** null: absent on that side. */
export type Change = {
  readonly path: string;
  readonly before: string | null;
  readonly after: string | null;
};
/** One participant that did not confirm. `not-asked`: it did not answer, because it does not know about the stop yet or because it failed.
 *  `reason`: only with `inconclusive`. */
export type Waiting = {
  readonly participant: string;
  readonly answer: "not-asked" | "pending" | "inconclusive";
  readonly items: readonly Item[];
  readonly reason: string | null;
};
