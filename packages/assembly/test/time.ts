import { createHook } from "node:async_hooks";
import type { ChildProcess } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { setImmediate } from "node:timers/promises";
import type { Clock } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import type { TestContext } from "vitest";

/** What the system does for this process, as Node names it: a file, a connection that opens. */
const work = /^(FSREQ(CALLBACK|PROMISE)|FILEHANDLECLOSEREQ|(PIPECONNECT|WRITE|SHUTDOWN)WRAP)$/;

/** Answers a function that waits until nothing of this process goes on by itself: who still waits for something waits for the clock. */
export function quietOf(t: TestContext): () => Promise<void> {
  // `process.getActiveResourcesInfo` does not show every one of them.
  const going = new Set<unknown>();
  let over = () => {};
  const end = (one: unknown) => {
    if (going.delete(one) && going.size === 0) over();
  };
  const begin = (message: unknown) => {
    const { process: program } = message as { process: ChildProcess };
    going.add(program);
    // Who waits for it waits for its outputs too: on a busy machine, they close some time after the end.
    program.once("close", () => end(program));
  };
  subscribe("child_process", begin);
  const hook = createHook({
    init(id, type) {
      if (work.test(type)) going.add(id);
    },
    after: end,
    trackPromises: false,
  }).enable();
  t.onTestFinished(() => {
    hook.disable();
    unsubscribe("child_process", begin);
  });
  return async () => {
    // What ended wakes up who waited for it, and the two sides of a connection of this process take turns.
    for (let turns = 0; turns < 50; turns += 1) {
      while (going.size > 0) {
        turns = 0;
        await new Promise<void>((resolve) => (over = resolve));
      }
      await setImmediate();
    }
  };
}

/** A controlled clock that knows when the next one wakes up. */
export function steppedClock(start: string) {
  const clock = controlledClock(start);
  const sleepers = new Set<{ readonly at: number }>();
  return {
    ...clock,
    async sleep(...[ms, signal]: Parameters<Clock["sleep"]>) {
      const sleeper = { at: clock.elapsed() + ms };
      sleepers.add(sleeper);
      await clock.sleep(ms, signal);
      sleepers.delete(sleeper);
    },
    /** To the next instant at which somebody wakes up, and never past `limit`, which is of `elapsed`. */
    async step(limit: number) {
      const next = Math.min(limit, ...[...sleepers].map(({ at }) => at));
      await clock.advance(next - clock.elapsed());
    },
  };
}
