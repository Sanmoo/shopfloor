import type { Discard, Loss, Reply } from "../commands/given.ts";
import { stillWorking, toConfirm } from "../texts/discard.ts";
import { commitShown } from "../texts/parts.ts";
import type { Work } from "./work.ts";

/** What Engineering says of an episode that is open. */
export type AtRisk = {
  readonly episode: string;
  readonly safePoint: string | null;
  readonly atRisk: readonly { readonly commit: string; readonly subject: string }[];
  readonly dataMissing: boolean;
  /** false: the activity still works there. */
  readonly discardable: boolean;
};

export const lossOf = ({ atRisk, dataMissing, safePoint }: AtRisk): Loss => ({
  commits: atRisk.map(commitShown),
  dataMissing,
  safePoint,
});

export type Sha256 = (text: string) => string;
/** Another one for each thing that the team may see. Two episodes may have the same to say, and who accepted one did not accept the other. */
const codeOf = ({ episode, safePoint, dataMissing, atRisk }: AtRisk, sha256: Sha256): string =>
  sha256(
    JSON.stringify([episode, safePoint, dataMissing, ...atRisk.map(({ commit }) => commit)]),
  ).slice(0, 6);

/** Why nothing is given up now. null: it is what the team saw, and accepted. `lineWith`: what accepts a list. */
export function refusalFor(
  risk: AtRisk,
  given: string | null,
  {
    lineWith,
    goesOn,
    sha256,
  }: {
    readonly lineWith: (code: string) => string;
    readonly goesOn: boolean;
    readonly sha256: Sha256;
  },
): Reply | null {
  if (!risk.discardable) return stillWorking;
  const code = codeOf(risk, sha256);
  return code === given ? null : toConfirm(lossOf(risk), { line: lineWith(code), code, goesOn });
}

/** Before Engineering is told. */
export const discarding = (work: Work, discard: Discard): Work => ({
  ...work,
  discards: [...work.discards, discard],
});
/** Nothing was lost because of it, after all. */
export function withoutDiscard(work: Work, act: string): Work {
  const discards = work.discards.filter((each) => each.act !== act);
  return discards.length === work.discards.length ? work : { ...work, discards };
}
