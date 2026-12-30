import type { Reason } from "../api/types.ts";
import { afterLook, beginLooks, isLookDue } from "./looks.ts";
import { secondsSince } from "./preparation.ts";
import { reasonOf } from "./reason.ts";
import {
  type Ending,
  isOpen,
  isOpening,
  isUncertain,
  type Outcome,
  type Resource,
  untoldOf,
} from "./resource.ts";

const openingSeconds = 3 * 60;
/** For the one try that is still made when its time passed with nobody looking. */
const lastTrySeconds = 10;
/** Counted from the sending before. There is no fourth one. */
const secondsBeforeSending = [0, 5 * 60, 30 * 60];
/** The provider answers between the instant of a look and its sending, and this takes longer in some looks than in others. */
const slackSeconds = 30;

/** For how long an instance that was just born may not be visible, or one that is ending may still be. */
export const secondsUnseen = 10;

/** Until then, to find the instance or not proves nothing of its end. */
export const readableFrom = ({ looks, sendings }: Ending): Temporal.Instant =>
  Temporal.Instant.from(sendings.at(-1) ?? looks.since).add({ seconds: secondsUnseen });

/** The last protection goes away and the end begins in the same record. */
export const beginEnding = (resource: Resource, reason: Outcome, now: string): Resource => ({
  ...resource,
  openProtections: [],
  looks: null,
  ending: { reason, looks: beginLooks(now), sendings: [] },
});

/** One protection goes away, and does not come back. When it is the last one of a sandbox that nobody saw stop, the end begins. */
export function release(
  resource: Resource,
  protection: Resource["openProtections"][number],
  now: string,
): Resource {
  if (!resource.isOffered) throw new Error(`the sandbox ${resource.id} was never offered`);
  if (!resource.openProtections.includes(protection)) return resource;
  const openProtections = resource.openProtections.filter((name) => name !== protection);
  const isLast = openProtections.length === 0;
  return isLast && isOpen(resource)
    ? beginEnding(resource, "vanished", now)
    : { ...resource, openProtections };
}

const isEnding = (resource: Resource): resource is Resource & { readonly ending: Ending } =>
  isOpen(resource) && resource.ending !== null;

/** The end of its slot still has something to do here. Not while nobody knows whether there is an instance, nor when there may be progress inside. */
export function isDismissable(resource: Resource): boolean {
  if (resource.isUsed) return false;
  if (!isOpen(resource)) return resource.cessation !== null && resource.openProtections.length > 0;
  return !isUncertain(resource) && resource.ending?.reason !== "slot-unusable";
}

/** What the end of its slot does to it. */
export const dismiss = (resource: Resource, now: string): Resource =>
  isDismissable(resource) ? letGo(resource, "slot-unusable", now) : resource;

/** An auxiliary one has something to let go of. `isNeeded`: its preparation still counts on it. */
export function isSpent(resource: Resource, isNeeded: boolean): boolean {
  if (resource.auxiliary === null) return false;
  if (!isOpen(resource)) return isDismissable(resource);
  return !isNeeded && resource.ending === null && !isUncertain(resource);
}

/** The Factory does not need this auxiliary one any more, or gave up what ran inside. */
export const retire = (resource: Resource, now: string): Resource =>
  isSpent(resource, false) ? letGo(resource, "image-changed", now) : resource;

function letGo(resource: Resource, reason: Outcome, now: string): Resource {
  if (!isOpen(resource)) return { ...resource, openProtections: [] };
  if (resource.creation === null) return { ...resource, outcome: reason };
  if (resource.ending) return { ...resource, ending: { ...resource.ending, reason } };
  return beginEnding(resource, reason, now);
}

/** There is a machine that may still act, or nobody knows. Of one that was not sent there is none. */
export const mayAct = (resource: Resource): boolean =>
  isOpen(resource) && resource.creation !== null;

const secondsLeftToOpen = (openingSince: string, now: string) =>
  openingSeconds - Temporal.Instant.from(openingSince).until(now).total("seconds");

/** For how long a try to open that begins now may take. */
export const secondsToTry = (openingSince: string, now: string): number =>
  Math.max(secondsLeftToOpen(openingSince, now), lastTrySeconds);

/** The program inside is not ready. Past its time, the sandbox ends without having been offered. */
export function giveUpOpening(resource: Resource, now: string): Resource {
  const { openingSince } = resource;
  if (!isOpening(resource) || openingSince === null) return resource;
  if (secondsLeftToOpen(openingSince, now) > 0) return resource;
  return beginEnding(resource, "not-operable", now);
}

/** The first look, on its instant, only sends: an instance that was just born may still not be visible, and that proves nothing. */
export const readsInstance = ({ looks }: Ending, now: string): boolean =>
  afterLook(looks, now).done > 1;

/** Whatever became of the ones before: to end it again changes nothing, and who asks has just seen it alive. */
export function maySendEnd({ sendings }: Ending, now: string): boolean {
  const last = sendings.at(-1);
  if (last === undefined) return true;
  const seconds = secondsBeforeSending[sendings.length];
  if (seconds === undefined) return false;
  // Now is before the last one only if the clock went back.
  const passed = Math.abs(Temporal.Instant.from(last).until(now).total("seconds"));
  return passed >= seconds - slackSeconds;
}

/** The look proved nothing. `waiting`: what the check of the key said. */
export function passLook(resource: Resource, waiting: Resource["waiting"], now: string): Resource {
  if (isEnding(resource)) {
    const { ending } = resource;
    return { ...resource, waiting, ending: { ...ending, looks: afterLook(ending.looks, now) } };
  }
  const { looks } = resource;
  if (looks === null) return resource;
  // One out of its turn does not take the place of the next.
  const next = isLookDue(looks, now) ? afterLook(looks, now) : looks;
  // Nobody creates while this is not known.
  return { ...resource, waiting, blocked: null, looks: next };
}

/** `cessation`: what a direct reading proved, in the account where the instance was born. */
export function cease(resource: Resource, cessation: NonNullable<Resource["cessation"]>): Resource {
  if (!isEnding(resource)) return resource;
  return { ...resource, waiting: null, cessation, outcome: resource.ending.reason };
}

/** From its record on it counts as sent. */
export function sendEnd(
  resource: Resource,
  now: string,
): { readonly aggregate: Resource; readonly answer: { readonly kind: "sent" | "not-sent" } } {
  if (!isEnding(resource) || !maySendEnd(resource.ending, now)) {
    return { aggregate: resource, answer: { kind: "not-sent" } };
  }
  const { looks, sendings } = resource.ending;
  const next = afterLook(looks, now);
  const ending: Ending = { ...resource.ending, looks: next, sendings: [...sendings, now] };
  // The next look may be half an hour away: one out of turn says sooner whether it stopped.
  const check = secondsSince(now, next.nextAt) > secondsUnseen ? now : resource.check;
  return { aggregate: { ...resource, waiting: null, ending, check }, answer: { kind: "sent" } };
}

/** The provider still shows the machine that stopped, and nobody asked it to erase it yet. */
export const awaitsCleaning = ({ cessation, openProtections, isCleaned }: Resource): boolean =>
  cessation === "ended" && openProtections.length === 0 && !isCleaned;

/** There is, or there may be, something to do. */
export const isPending = (resource: Resource): boolean =>
  isOpen(resource) ||
  untoldOf(resource).length > 0 ||
  awaitsCleaning(resource) ||
  isDismissable(resource);

/** It is asked for once, and never again, whatever becomes of it. */
export const clean = (
  resource: Resource,
): { readonly aggregate: Resource; readonly answer: { readonly kind: "asked" | "not-asked" } } =>
  awaitsCleaning(resource)
    ? { aggregate: { ...resource, isCleaned: true }, answer: { kind: "asked" } }
    : { aggregate: resource, answer: { kind: "not-asked" } };

/** Why a sandbox still holds its slot. Empty: it does not. A machine that stopped, and that the provider still shows, does not. */
export function holding(resource: Resource): readonly Reason[] {
  const { creation, instance, openProtections, cessation } = resource;
  // It was never created.
  if (!isOpen(resource) && instance === null) return [];
  if (creation !== null && instance === null) return [reasonOf("creation-uncertain")];
  if (openProtections.length > 0) return openProtections.map((name) => reasonOf(`${name}-open`));
  return cessation === null ? [reasonOf("cessation-unconfirmed")] : [];
}
