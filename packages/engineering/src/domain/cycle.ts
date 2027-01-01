import { delay, observation } from "@factory/shared/retry";

/** What did not conclude. Nobody asks again before `retryAt`, nor before the cadence. `failures`: in a row. A limit of GitHub is not one. */
type Trouble = { readonly failures: number; readonly retryAt: string };
/** The readings of the pull requests, one after the other. */
export type Cycle = {
  /** Of the last one. null: none yet. */
  readonly startedAt: string | null;
  /** Nothing came in the last one. */
  readonly trouble: Trouble | null;
  /** What makes every request fail that asks for it, and goes in one of its own: by the name of a repository, or by the node of a pull request. */
  readonly apart: Readonly<Record<string, Trouble>>;
  /** A request failed whole in the last one. Asked again in parts, it costs many: when the fault is not of what it asks for, each cycle would do it, and use up the limit. */
  readonly division: Trouble | null;
};
export const noCycle: Cycle = { startedAt: null, trouble: null, apart: {}, division: null };

/** A pull request to read. `repository`: as the team wrote it, in lower case. */
export type Followed = {
  readonly unit: string;
  readonly node: string;
  readonly repository: string;
};
/** The ones of one request. */
type Group = readonly Followed[];
/** How a request ended. `failed`: it may be because of what it asked for. `not-done`: it is not. `notBefore`: GitHub asked for that. */
export type Reading =
  | { readonly kind: "read" }
  | { readonly kind: "limited"; readonly until: string }
  | { readonly kind: "failed" | "not-done"; readonly notBefore: string | null };
export type Asked = { readonly group: Group; readonly reading: Reading };

export const secondsAfter = (instant: string, seconds: number): string =>
  Temporal.Instant.from(instant).add({ seconds }).toString({ fractionalSecondDigits: 3 });
/** The order of the text of an instant is the order of time. */
const latest = (first: string, ...others: readonly (string | null)[]): string =>
  others.reduce<string>((one, other) => (other !== null && other > one ? other : one), first);

/** When the next one starts, or null if it is time. `cadence`: in seconds. */
export function nextCycle(
  { startedAt, trouble }: Cycle,
  cadence: number,
  now: string,
): string | null {
  // One that starts in the future was recorded before the clock went back.
  if (startedAt === null || startedAt > now) return null;
  const next = latest(secondsAfter(startedAt, cadence), trouble && trouble.retryAt);
  return next > now ? next : null;
}

/** Recorded before the first request: a fall from here on does not start another before its time. After the clock went back, nobody waits for an instant of before. */
export function begun(last: Cycle, startedAt: string): Cycle & { readonly startedAt: string } {
  const { trouble, apart, division } = last;
  const wentBack = last.startedAt !== null && last.startedAt > startedAt;
  const dueNow = (one: Trouble) => ({ ...one, retryAt: startedAt });
  const due = Object.entries(apart).map(([key, one]) => [key, dueNow(one)]);
  return {
    startedAt,
    trouble: trouble && dueNow(trouble),
    apart: wentBack ? Object.fromEntries(due) : apart,
    division: wentBack && division ? dueNow(division) : division,
  };
}

const inOne = 25;
const inParts = (all: Group): Group[] =>
  Array.from({ length: Math.ceil(all.length / inOne) }, (_, index) =>
    all.slice(index * inOne, (index + 1) * inOne),
  );

/** What is asked now, and how. First the ones that go together: what goes apart may take long to fail. The ones apart whose time has not come stay out. */
export function requestsFor(all: Group, apart: Cycle["apart"], now: string): Group[] {
  const keyOf = ({ node, repository }: Followed) => [node, repository].find((key) => apart[key]);
  const { together = [], alone = [] } = Object.groupBy(all, (one) =>
    keyOf(one) === undefined ? "together" : "alone",
  );
  const due = alone.filter((one) => apart[keyOf(one)!]!.retryAt <= now);
  return [together, ...Map.groupBy(due, keyOf).values()].flatMap(inParts);
}

/** The same, in more requests: one for each repository or, when there is only one, for each pull request. None: it cannot be divided. */
export function divided(group: Group): Group[] {
  const ofEach = [...Map.groupBy(group, ({ repository }) => repository).values()];
  if (ofEach.length > 1) return ofEach;
  return group.length > 1 ? group.map((one) => [one]) : [];
}

function troubled(
  before: Trouble | null | undefined,
  notBefore: readonly (string | null)[],
  startedAt: string,
): Trouble {
  const failures = before?.failures ?? 0;
  const retryAt = secondsAfter(startedAt, delay(observation, failures)!);
  return { failures: failures + 1, retryAt: latest(retryAt, ...notBefore) };
}

/** After the first requests. `parts`: what to ask again now. Before the time to divide, one that failed whole blames nobody, and the next cycle asks for it again. */
export function afterFirst<One extends Asked>(
  { division, startedAt }: Cycle & { readonly startedAt: string },
  first: readonly One[],
): { readonly known: One[]; readonly parts: Group[]; readonly division: Trouble | null } {
  const known: One[] = [];
  const unblamed: One[] = [];
  const parts: Group[] = [];
  for (const one of first) {
    const { group, reading } = one;
    const smaller = divided(group);
    if (reading.kind === "failed" && smaller.length > 0) {
      parts.push(...smaller);
      unblamed.push({ ...one, reading: { ...reading, kind: "not-done" } });
    } else known.push(one);
  }
  if (division && division.retryAt > startedAt && parts.length > 0)
    return { known: [...known, ...unblamed], parts: [], division };
  return { known, parts, division: parts.length > 0 ? troubled(division, [], startedAt) : null };
}

/** What came is no longer apart, and what failed is. Only for a cycle where something came: without that, nobody knows whose fault it is. */
function apartAfter(
  apart: Cycle["apart"],
  all: Group,
  asked: readonly Asked[],
  startedAt: string,
): Cycle["apart"] {
  const followed = new Set(all.flatMap(({ node, repository }) => [node, repository]));
  const next = new Map(Object.entries(apart).filter(([key]) => followed.has(key)));
  for (const { group, reading } of asked) {
    // By now, one that failed asked for only one repository.
    const [{ node, repository }] = group as [Followed];
    const key = group.length === 1 ? node : repository;
    if (reading.kind === "failed")
      next.set(key, troubled(apart[key], [reading.notBefore], startedAt));
    if (reading.kind === "read")
      for (const one of group) for (const came of [one.node, one.repository]) next.delete(came);
  }
  return Object.fromEntries(next);
}

/** After the last request of the cycle that began. `all`: what is followed now. */
export function concluded(
  current: Cycle & { readonly startedAt: string },
  all: Group,
  asked: readonly Asked[],
): Cycle {
  const { startedAt, trouble, apart, division } = current;
  const readings = asked.map(({ reading }) => reading);
  const isAnyRead = readings.some(({ kind }) => kind === "read");
  const limits = readings.flatMap((one) => (one.kind === "limited" ? one.until : []));
  const refusals = readings.flatMap((one) => ("notBefore" in one ? [one.notBefore] : []));
  if (refusals.length > 0 && !isAnyRead)
    return { ...current, trouble: troubled(trouble, [...refusals, ...limits], startedAt) };
  const failures = isAnyRead ? 0 : (trouble?.failures ?? 0);
  return {
    startedAt,
    trouble: limits.length > 0 ? { failures, retryAt: latest(startedAt, ...limits) } : null,
    apart: apartAfter(apart, all, asked, startedAt),
    division,
  };
}

/** Points in an hour, with a cycle a minute: twice what was measured. */
const ceilings = [
  { pullRequests: 17, repositories: 6, points: 120 },
  { pullRequests: 50, repositories: 25, points: 240 },
];
/** Of the smallest scenario that is large enough, or null if none is. */
export function ceilingOf(all: Group): number | null {
  const repositories = new Set(all.map(({ repository }) => repository)).size;
  const isEnough = (size: (typeof ceilings)[number]) =>
    all.length <= size.pullRequests && repositories <= size.repositories;
  return ceilings.find(isEnough)?.points ?? null;
}
