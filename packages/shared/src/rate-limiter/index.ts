import { readFile } from "node:fs/promises";
import { textOf, type Clock } from "../clock/index.ts";
import { writeDurably } from "../files/index.ts";
import type { Log } from "../log/index.ts";

export type Purpose =
  | "periodic"
  | "sweep"
  | "on-demand"
  | "verification"
  | "effect"
  | "reconciliation"
  | "agent-read";
/** `credential`: 'github:<App id>'. `bucket` null: the whole credential is closed. */
export type Window = {
  readonly credential: string;
  readonly bucket: string | null;
  readonly until: string;
};
export type ModuleUsage = {
  readonly module: string;
  readonly lastCycleMilliseconds: number | null;
  readonly hourlyCeiling: number | null;
  readonly aboveCeiling: boolean; // `periodic` and `sweep` units of the last 60 minutes
  readonly calls: readonly {
    readonly credential: string;
    readonly purpose: string;
    readonly calls: number;
    readonly units: number;
  }[]; // last 60 minutes
};
export type CredentialUsage = {
  readonly credential: string;
  readonly buckets: readonly {
    readonly bucket: string;
    readonly remaining: number;
    readonly readAt: string;
  }[];
  readonly appCalls: number; // the `app` bucket, outside the modules
};
/** What the assembly hands to Administration. */
export type RateUsage = {
  usage(): {
    readonly modules: readonly ModuleUsage[];
    readonly credentials: readonly CredentialUsage[];
    readonly windows: readonly Window[];
  };
};
/** What `github/` receives. An instant that is a number is in milliseconds since 1970. */
export type RateLimiter = RateUsage & {
  /** When a request may leave, if a window holds it now. `isFirst`: `periodic` or for a token; the others leave 5 s later. */
  closedUntil(r: {
    credential: string;
    bucket: string | null;
    isFirst: boolean;
  }): Temporal.Instant | undefined;
  /** Opens a window, or postpones its end. Closed at once; the promise is of the file. Without `until`, the limiter chooses. */
  close(r: {
    credential: string;
    bucket: string | null;
    sentAt: number;
    until: number | undefined;
  }): Promise<void>;
  /** The provider answered a request sent at `sentAt`: from the end of the last window on, the signals in a row start over. */
  answered(credential: string, sentAt: number): Promise<void>;
  /** At most 4 at the same time for each credential. Answers nothing, without calling `work`, if the signal aborts the wait. */
  inTurn<T>(
    r: { credential: string; isFirst: boolean; signal: AbortSignal | undefined },
    work: () => Promise<T>,
  ): Promise<T | undefined>;
  /** `module` null: the `app` bucket. `remaining` null: the provider did not say. */
  count(call: {
    credential: string;
    bucket: string;
    module: string | null;
    purpose: Purpose | null;
    units: number;
    remaining: number | null;
  }): void;
  cycleEnded(
    module: string,
    cycle: { startedAt: string; endedAt: string; hourlyCeiling: number | null },
  ): void;
};

type Item = { credential: string; bucket: string | null; until: number; signals: number };

const second = 1000;
const hour = 60 * 60 * second;
const day = 24 * hour;
const places = 4;
/** After the end of a window, `periodic` goes ahead of the other purposes. */
export const othersWait = 5 * second;
/** By how many signals of a secondary limit came in a row. */
const waits = [60, 120, 240, 480, 900].map((seconds) => seconds * second);

const instantOf = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms);
const textAt = (ms: number) => textOf(instantOf(ms));

async function load(file: string, now: number): Promise<Item[]> {
  const { format, windows } = JSON.parse(await readFile(file, "utf8")) as {
    format: unknown;
    windows: (Window & { signals: number })[];
  };
  if (format !== 1) throw new Error(`${file} has an unknown format`);
  return windows.map(({ credential, bucket, until, signals }) => ({
    credential,
    bucket,
    until: Math.min(Temporal.Instant.from(until).epochMilliseconds, now + day),
    signals,
  }));
}

const openWindows = (items: readonly Item[], now: number): Window[] =>
  items
    .filter(({ until }) => until > now)
    .map(({ credential, bucket, until }) => ({ credential, bucket, until: textAt(until) }));

/** Reads the file once. An absent file, which is the usual, or a damaged one means no window. */
export async function openRateLimiter(deps: {
  file: string;
  clock: Clock;
  log: Log;
}): Promise<RateLimiter> {
  const { file, clock, log } = deps;
  const nowMs = () => clock.now().epochMilliseconds;

  let items: Item[] = [];
  try {
    items = await load(file, nowMs());
  } catch (error) {
    const isAbsent = (error as NodeJS.ErrnoException).code === "ENOENT";
    if (!isAbsent) log({ code: "provider-limits-ignored", error });
  }
  let saved = Promise.resolve();
  const queues = new Map<
    string,
    { free: number; waiting: { isFirst: boolean; start: () => void }[] }
  >();
  let calls: (Parameters<RateLimiter["count"]>[0] & { at: number })[] = [];
  const quotas = new Map<string, Map<string, { remaining: number; readAt: string }>>();
  const cycles = new Map<string, Parameters<RateLimiter["cycleEnded"]>[1]>();

  const find = (credential: string, bucket: string | null) =>
    items.find((item) => item.credential === credential && item.bucket === bucket);

  /** One write at a time. Each one takes what the memory has when it starts. */
  function save(): Promise<void> {
    saved = saved.then(async () => {
      items = items.filter(({ until, signals }) => signals > 0 || nowMs() < until + othersWait);
      const windows = items.map((item) => ({ ...item, until: textAt(item.until) }));
      try {
        await writeDurably(file, `${JSON.stringify({ format: 1, windows }, null, 2)}\n`);
      } catch (error) {
        log({ code: "provider-limits-not-saved", error });
      }
    });
    return saved;
  }

  function forgetOldCalls() {
    const now = nowMs();
    calls = calls.filter(({ at }) => now - at < hour);
  }

  function usageOf(module: string): ModuleUsage {
    const cycle = cycles.get(module);
    const own = calls.filter((call) => call.module === module);
    const unitsOf = (some: typeof calls) => some.reduce((sum, { units }) => sum + units, 0);
    const ofCycles = own.filter(({ purpose }) => purpose === "periodic" || purpose === "sweep");
    const groups = Map.groupBy(own, ({ credential, purpose }) => `${credential} ${purpose}`);
    return {
      module,
      lastCycleMilliseconds: cycle
        ? Temporal.Instant.from(cycle.startedAt).until(cycle.endedAt).total("milliseconds")
        : null,
      hourlyCeiling: cycle?.hourlyCeiling ?? null,
      aboveCeiling: unitsOf(ofCycles) > (cycle?.hourlyCeiling ?? Number.POSITIVE_INFINITY),
      calls: [...groups.values()].map((group) => ({
        credential: group[0]!.credential,
        purpose: String(group[0]!.purpose),
        calls: group.length,
        units: unitsOf(group),
      })),
    };
  }

  return {
    closedUntil({ credential, bucket, isFirst }) {
      const end = Math.max(
        find(credential, null)?.until ?? 0,
        find(credential, bucket)?.until ?? 0,
      );
      const until = isFirst ? end : end + othersWait;
      return until > nowMs() ? instantOf(until) : undefined;
    },

    async close({ credential, bucket, sentAt, until }) {
      const now = nowMs();
      let item = find(credential, bucket);
      if (!item) items.push((item = { credential, bucket, until: 0, signals: 0 }));
      // What was already in flight when the window opened is the same signal.
      if (bucket === null && (sentAt >= item.until || item.signals === 0)) item.signals += 1;
      const wait = waits[Math.min(Math.max(item.signals, 1), waits.length) - 1]!;
      const end = Math.min(Math.max(until ?? now + wait, now + second), now + day);
      if (end <= item.until) return;
      item.until = end;
      await save();
    },

    async answered(credential, sentAt) {
      const item = find(credential, null);
      if (!item || item.signals === 0 || sentAt < item.until) return;
      item.signals = 0;
      await save();
    },

    async inTurn({ credential, isFirst, signal }, work) {
      const queue = queues.getOrInsertComputed(credential, () => ({ free: places, waiting: [] }));
      if (queue.free > 0) {
        queue.free -= 1;
      } else {
        const { promise, resolve } = Promise.withResolvers<boolean>();
        const turn = { isFirst, start: () => resolve(true) };
        const leave = () => {
          queue.waiting = queue.waiting.filter((other) => other !== turn);
          resolve(false);
        };
        const ahead = queue.waiting.findIndex((other) => isFirst && !other.isFirst);
        queue.waiting.splice(ahead === -1 ? queue.waiting.length : ahead, 0, turn);
        signal?.addEventListener("abort", leave);
        if (signal?.aborted) leave();
        const hasTurn = await promise;
        signal?.removeEventListener("abort", leave);
        if (!hasTurn) return undefined;
      }
      try {
        return await work();
      } finally {
        const next = queue.waiting.shift();
        if (next) next.start();
        else queue.free += 1;
      }
    },

    count(call) {
      forgetOldCalls();
      calls.push({ ...call, at: nowMs() });
      const { credential, bucket, remaining } = call;
      const buckets = quotas.getOrInsertComputed(credential, () => new Map());
      if (remaining !== null) buckets.set(bucket, { remaining, readAt: textAt(nowMs()) });
    },

    cycleEnded(module, cycle) {
      cycles.set(module, cycle);
    },

    usage() {
      forgetOldCalls();
      const modules = new Set([...cycles.keys(), ...calls.flatMap(({ module }) => module ?? [])]);
      return {
        modules: [...modules].map(usageOf),
        credentials: [...quotas].map(([credential, buckets]) => ({
          credential,
          buckets: [...buckets].map(([bucket, quota]) => ({ bucket, ...quota })),
          appCalls: calls.filter((call) => call.credential === credential && call.module === null)
            .length,
        })),
        windows: openWindows(items, nowMs()),
      };
    },
  };
}

/** With the Controller stopped: the windows still open in the file. */
export async function readWindows(file: string, clock: Clock): Promise<readonly Window[]> {
  const now = clock.now().epochMilliseconds;
  try {
    return openWindows(await load(file, now), now);
  } catch {
    // The same as for who opens it, which is also who logs it: no window.
    return [];
  }
}
