import type { Change, Debt, Episode, Look, OccurrenceId, Unsaved } from "./change.ts";
import { isOf, progressOf } from "./delivery.ts";
import { type Fact, plain, quoted, shortOf } from "./fact.ts";
import type { CheckoutState, TipsRead } from "./inspection.ts";

/** What may be lost with a sandbox. */
export type Risk = {
  readonly episode: string;
  readonly cause: Fact;
  readonly safePoint: string;
  readonly atRisk: readonly Fact[];
  readonly dataMissing: boolean;
};

export const lookIn = ({ looks }: Change, sandbox: string): Look | undefined =>
  looks.find((look) => look.sandbox === sandbox);
export const leftIn = ({ left }: Change, sandbox: string) =>
  left.find((each) => each.sandbox === sandbox);
export const openEpisodeIn = ({ episodes }: Change, sandbox: string): Episode | undefined =>
  episodes.find((episode) => episode.isOpen && episode.sandbox === sandbox);

export const nothing: Unsaved = {
  commits: [],
  isDataMissing: false,
  hasStash: false,
  nested: { total: 0, names: [] },
};

/** Only at the commits, while the agent works. */
export const glanceAt = (sandbox: string, { head, branch, onlyThere }: TipsRead): Look => ({
  sandbox,
  head,
  branch,
  emergency: null,
  ...onlyThere,
  hasFiles: true,
  hasStash: false,
  nested: nothing.nested,
  isLast: false,
});
/** `isLast`: nobody works there from now on. */
export const lookAt = (sandbox: string, state: CheckoutState, isLast: boolean): Look => ({
  ...glanceAt(sandbox, state),
  hasFiles: state.uncommitted.total + state.untracked.total > 0,
  hasStash: state.hasStash,
  nested: state.nested,
  isLast,
});
export const isNothing = ({ commits, isDataMissing, hasStash, nested }: Unsaved): boolean =>
  commits.length === 0 && !isDataMissing && !hasStash && nested.total === 0;

/** The last commits of what was seen, with the one of the Factory in the place of HEAD. */
export const tipsOf = ({ head, branch, emergency }: Look): readonly string[] =>
  [...new Set([emergency ?? head, branch])].filter((tip) => tip !== null);

/** What of the look came to the Installation. `tips`: also the newest commit that did, when it is behind one that did not. `commits`: all of them. */
export type Came = { readonly tips: readonly string[]; readonly commits: readonly string[] };

/** The part of the look that came: in the place of a tip that did not is what came behind it. */
export function cameOf(look: Look, { tips }: Came): Look {
  const { head, branch } = look;
  const emergency = tips.find((tip) => tip === look.emergency) ?? null;
  const behind = tips.find((tip) => ![head, branch, look.emergency].includes(tip)) ?? null;
  const cameTo = (tip: string | null) => (tip === null || tips.includes(tip) ? tip : behind);
  return { ...look, emergency, head: emergency ?? cameTo(head), branch: cameTo(branch) };
}

/** `isFresh`: nobody worked there since the look. */
export function unsavedOf(look: Look, came: Came, isFresh: boolean): Unsaved {
  const { head, branch, emergency, hasStash, nested } = look;
  const isHere = (tip: string | null) => tip === null || came.tips.includes(tip);
  // It has HEAD behind it.
  const hasEmergency = emergency !== null && isHere(emergency);
  const isWhole = isHere(branch) && (hasEmergency || isHere(head));
  const commits = isWhole
    ? []
    : look.commits.filter(({ commit }) => !came.commits.includes(commit));
  // A tip that the unit had, and is not here any more, is in no list.
  const isHidden = !isWhole && (commits.length === 0 || look.isCut);
  const hasFiles = look.hasFiles && !hasEmergency;
  return { commits, isDataMissing: hasFiles || isHidden || !isFresh, hasStash, nested };
}

/** Whether the unit already had all that it shows. */
export const isSafe = ({ commits, isCut, hasFiles, hasStash, nested }: Look): boolean =>
  commits.length === 0 && !isCut && !hasFiles && !hasStash && nested.total === 0;
/** Takes the place of the one before it. When all that it shows is safe, there is none. */
export function withLook<Any extends Change>(change: Any, look: Look): Any {
  const others = change.looks.filter(({ sandbox }) => sandbox !== look.sandbox);
  return { ...change, looks: isSafe(look) ? others : [...others, look] };
}
/** They are here: a loss that was recorded meanwhile does not say them any more. */
const withFound = <Any extends Change>(change: Any, found: readonly string[]): Any => ({
  ...change,
  occurrences: change.occurrences.map((occurrence) => ({
    ...occurrence,
    losses: occurrence.losses.map((loss) => ({
      ...loss,
      commits: loss.commits.filter(({ commit }) => !found.includes(commit)),
    })),
  })),
});
/** Nobody looks for it any more. */
export const withoutLook = <Any extends Change>(change: Any, sandbox: string): Any => ({
  ...change,
  looks: change.looks.filter((look) => look.sandbox !== sandbox),
});
/** Some of what was seen is here, and only the rest is looked for from now on. */
export function withCame<Any extends Change>(change: Any, look: Look, came: Came): Any {
  const { sandbox, head, branch, emergency, hasFiles, commits } = look;
  const ifMissing = (tip: string | null) => (tip !== null && came.tips.includes(tip) ? null : tip);
  const hasEmergency = emergency !== null && ifMissing(emergency) === null;
  const rest: Look = {
    ...look,
    head: ifMissing(head),
    branch: ifMissing(branch),
    emergency: ifMissing(emergency),
    hasFiles: hasFiles && !hasEmergency,
    commits: commits.filter(({ commit }) => !came.commits.includes(commit)),
  };
  const looks = change.looks.map((each) => (each.sandbox === sandbox ? rest : each));
  return { ...withFound(change, came.commits), looks };
}
/** All the commits of the look came, and only the files may still be only there. */
export const withCommits = <Any extends Change>(change: Any, look: Look): Any => {
  const found = look.commits.map(({ commit }) => commit);
  return settled(
    withLook(withFound(change, found), {
      ...look,
      head: null,
      branch: null,
      emergency: null,
      commits: [],
      isCut: false,
    }),
    look.sandbox,
  );
};

export const withDebt = <Any extends Change>(change: Any, debt: Debt): Any => ({
  ...change,
  debts: [...change.debts, debt],
});
/** Also what tells a debt apart from every other. */
export const keyOf = (debt: Debt): string =>
  [debt.act, debt.sandbox, ...("episode" in debt ? [debt.episode] : [])].join(" ");
export const firstDebtIn = ({ debts }: Change, sandbox: string): Debt | undefined =>
  debts.find((debt) => debt.sandbox === sandbox);
/** Two may have told the same. */
export const paid = (change: Change, debt: Debt): Change => ({
  ...change,
  debts: change.debts.filter((each) => keyOf(each) !== keyOf(debt)),
});
/** The ones that Resources still has to be told something about. */
export const sandboxesOwing = ({ debts }: Change): ReadonlySet<string> =>
  new Set(debts.map(({ sandbox }) => sandbox));
/** In the work loop. */
export const objectOf = (episode: string) => `episode/${episode}`;
/** The ones that the team asked to try again. */
export const askedIn = ({ episodes }: Change): readonly Episode[] =>
  episodes.filter(({ isOpen, askedBy }) => isOpen && askedBy !== null);
/** Whether another module still has to be told something, or the team asked for one more try. */
export const isOwing = (change: Change): boolean =>
  change.debts.length > 0 || askedIn(change).length > 0;

/** `isActive`: the agent goes on there. */
type Tried = {
  readonly at: string;
  readonly cause: Fact;
  readonly unsaved: Unsaved;
  readonly isActive: boolean;
};
const triedIn = ({ at, cause, unsaved: { commits, ...others }, isActive }: Tried) => ({
  lastTriedAt: at,
  cause,
  atRisk: commits,
  ...others,
  // What it does from now on is in no look.
  isDataMissing: others.isDataMissing || isActive,
  isActive,
});
/** Changes the episode that is open there, if there is one. */
export const withEpisode = <Any extends Change>(
  change: Any,
  sandbox: string,
  other: Partial<Episode>,
): Any => ({
  ...change,
  episodes: change.episodes.map((each) =>
    each === openEpisodeIn(change, sandbox) ? { ...each, ...other } : each,
  ),
});
/** The same as `atRisk`, for who opens no episode. */
export const triedAgain = <Any extends Change>(change: Any, sandbox: string, tried: Tried): Any =>
  withEpisode(change, sandbox, triedIn(tried));
/** One more try to save the work of the sandbox failed. `id`: of the episode, if there is none open yet. */
export function atRisk<Any extends Change>(
  change: Any,
  sandbox: string,
  { id, ...tried }: Tried & { readonly id: string },
): Any {
  const known = triedAgain(change, sandbox, tried);
  if (openEpisodeIn(known, sandbox) !== undefined) return known;
  const { at: openedAt } = tried;
  const byTeam = { discardedBy: null, askedBy: null };
  const episode = { id, sandbox, isOpen: true, openedAt, ...byTeam, ...triedIn(tried) };
  const opened = { ...change, episodes: [...change.episodes, episode] };
  return withDebt(opened, { sandbox, act: "openEpisode", episode: id });
}
/** The try that the command asked for ended. One that came in the meantime still has its own. */
export const triedFor = (change: Change, { sandbox, askedBy }: Episode): Change =>
  openEpisodeIn(change, sandbox)?.askedBy === askedBy
    ? withEpisode(change, sandbox, { askedBy: null })
    : change;
/** The work of the sandbox was saved, or it was lost. */
export function settled<Any extends Change>(change: Any, sandbox: string): Any {
  const known = openEpisodeIn(change, sandbox);
  if (known === undefined) return change;
  const next = withEpisode(change, sandbox, { isOpen: false });
  return withDebt(next, { sandbox, act: "closeEpisode", episode: known.id });
}

/** The last good commit of the occurrence that worked there, or where it began. */
export function safePointIn(change: Change, sandbox: string): string {
  const code = change.sandboxes.find((each) => each.sandbox === sandbox) as OccurrenceId;
  const occurrence = change.occurrences.findLast(isOf(code))!;
  return progressOf(occurrence)?.commit ?? occurrence.entry;
}
/** Whether there may be more at risk than its commits. */
export const isMoreAtRisk = ({ isDataMissing, hasStash, nested }: Episode): boolean =>
  isDataMissing || hasStash || nested.total > 0;

/** Of the episode that is open there. */
export function riskIn(change: Change, sandbox: string): Risk {
  const episode = openEpisodeIn(change, sandbox)!;
  return {
    episode: episode.id,
    cause: episode.cause,
    safePoint: safePointIn(change, sandbox),
    atRisk: episode.atRisk.map(({ commit, subject }) => ({
      code: "commit",
      // Who shows it has only text: out of the code, the agent would call people, and put links in what the Factory says.
      text: [shortOf(commit), subject]
        .filter((each) => plain(each).trim() !== "")
        .map(quoted)
        .join(" "),
    })),
    dataMissing: isMoreAtRisk(episode),
  };
}
