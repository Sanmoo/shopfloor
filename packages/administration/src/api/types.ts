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
