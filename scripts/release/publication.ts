/** As GitHub answers. */
export interface Release {
  readonly id: number;
  readonly tag_name: string;
  readonly draft: boolean;
  /** null: a draft. */
  readonly published_at: string | null;
  readonly assets: readonly { readonly name: string; readonly digest: string | null }[];
}

/** The tag of the last one that was published. Empty: there is none. A draft has no date, and never counts. */
export const lastOf = (releases: readonly Release[]): string =>
  releases
    .map(({ tag_name, published_at }) => ({ tag: tag_name, at: published_at ?? "" }))
    .reduce((last, one) => (one.at > last.at ? one : last), { tag: "", at: "" }).tag;

export interface Wanted {
  readonly tag: string;
  readonly commit: string;
  readonly archive: string;
  readonly sha256: string;
  /** What `lastOf` gave when the run began. */
  readonly last: string;
}

export type Decision =
  | { readonly kind: "already-published" }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "publish"; readonly leftOver: readonly Release[] };

/** A published Release never changes, so everything is decided before. `tagged` is the commit of the tag, if it exists. */
export function decide(
  releases: readonly Release[],
  tagged: string | undefined,
  { tag, commit, archive, sha256, last }: Wanted,
): Decision {
  const ofThisTag = releases.filter(({ tag_name }) => tag_name === tag);
  const published = ofThisTag.find(({ draft }) => !draft);
  if (published !== undefined) {
    const digest = published.assets.find(({ name }) => name === archive)?.digest;
    if (tagged === commit && digest === `sha256:${sha256}`) return { kind: "already-published" };
    return refused(`${tag} já está publicada, com outro commit ou outro arquivo.`);
  }

  const now = lastOf(releases);
  if (now !== last)
    return refused(
      `A última Release é ${now || "nenhuma"}, e era ${last || "nenhuma"} quando este pedido começou.`,
    );
  // The Release would take the commit of the tag, and not this one.
  if (tagged !== undefined && tagged !== commit)
    return refused(`A tag ${tag} já existe, noutro commit.`);
  return { kind: "publish", leftOver: ofThisTag };
}

const refused = (reason: string): Decision => ({
  kind: "refused",
  message: `${reason} Nada foi publicado: peça a publicação de novo.`,
});
