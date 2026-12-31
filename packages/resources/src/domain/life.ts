import type { Situation } from "../api/sandbox-situation.ts";
import { cease, secondsUnseen } from "./ending.ts";
import { beginLooksLater, type Looks } from "./looks.ts";
import { secondsSince } from "./preparation.ts";
import { afterSilence } from "./reason.ts";
import { isOpen, isOperable, isUncertain, type Resource } from "./resource.ts";

/** Somebody has to find out whether it still runs. The looks that already go on stay as they are. */
export const beginReading = (resource: Resource, looks: Looks): Resource =>
  isOperable(resource) && resource.looks === null ? { ...resource, looks } : resource;

/** Nobody knows whether it still runs, and somebody is finding out. */
export const isVerifying = (resource: Resource): boolean =>
  isOperable(resource) && resource.looks !== null;

/** It came back, and who uses it has to hear of it. */
export const seeAlive = (resource: Resource): Resource =>
  isVerifying(resource)
    ? { ...resource, looks: null, waiting: null, returns: resource.returns + 1 }
    : resource;

/** It stopped, and the Factory did not ask for it. The protections stay: who answers for each one still has to say what was lost. */
export const vanish = (resource: Resource, cessation: NonNullable<Resource["cessation"]>) =>
  isOperable(resource)
    ? { ...resource, looks: null, waiting: null, cessation, outcome: "vanished" as const }
    : resource;

/** A reading out of turn was asked for, and there is something to read. */
export function isCheckDue(resource: Resource, now: string): boolean {
  const { check, looks, ending, isReady } = resource;
  if (check === null || !isOpen(resource)) return false;
  // Until its first look passes, the creation may still be on its way.
  if (isUncertain(resource)) return looks!.done > 1;
  if (ending === null) return isReady;
  return secondsSince(ending.sendings.at(-1) ?? ending.looks.since, now) >= secondsUnseen;
}

/** The one that was asked for at that instant was made. There may be another one since. */
export const closeCheck = (resource: Resource, asked: string): Resource =>
  resource.check === asked ? { ...resource, check: null } : resource;

/** What a reading out of turn says. The looks that are marked stay as they are, and with them what the Factory still sends. */
export function see(
  resource: Resource,
  seen: "alive" | "terminal" | "absent" | "failed" | "provider-silent",
  now: string,
): Resource {
  switch (seen) {
    case "terminal":
    case "absent": {
      const cessation = seen === "terminal" ? "ended" : seen;
      return resource.ending ? cease(resource, cessation) : vanish(resource, cessation);
    }
    case "alive":
      return { ...seeAlive(resource), waiting: null };
    case "failed":
      return { ...beginReading(resource, beginLooksLater(now)), waiting: null };
    case "provider-silent":
      return {
        ...beginReading(resource, beginLooksLater(now)),
        waiting: afterSilence(resource.waiting),
      };
  }
}

export function situationOf(resource: Resource): Situation {
  if (!isOpen(resource)) return { kind: "ceased" };
  return { kind: isOperable(resource) && resource.looks === null ? "alive" : "verifying" };
}
