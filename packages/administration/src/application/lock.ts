import type { Clock, Holder, InstallationLock } from "./ports.ts";

export type LockAnswer =
  | { readonly kind: "held"; release(): void }
  | { readonly kind: "busy"; readonly holder: "controller" | "cli"; readonly pid: number };

/** In milliseconds. The Controller waits more: a query of the CLI, just when it starts again, does not leave the Factory stopped. */
const patience = { controller: 30_000, cli: 5_000 };
const pause = 500;

export async function takeLock(
  who: Holder["holder"],
  lock: InstallationLock,
  clock: Clock,
): Promise<LockAnswer> {
  const deadline = clock.elapsed() + patience[who];
  for (;;) {
    const taken = lock.take(who);
    if (taken) return { kind: "held", ...taken };

    const said = lock.read();
    const holder = said && lock.isAlive(said.pid) ? said : null;
    const isLate = clock.elapsed() >= deadline;
    if (holder && (holder.holder === "controller" || isLate)) return { kind: "busy", ...holder };
    if (isLate) {
      const file = JSON.stringify(said);
      throw new Error(`the lock is taken, and its file cites no running process: ${file}`);
    }
    await clock.sleep(pause);
  }
}
