import { askedAgain, type Effect, type Intention, isComment, newEffect } from "./effect.ts";
import type { Ticket } from "./ticket.ts";

/** Two of the same decision leave in this order. */
const order: Readonly<Record<Intention["type"], number>> = {
  claim: 0,
  "admission-label": 1,
  cancellation: 2,
  close: 3,
};

/** What a decision makes the Factory owe to the ticket. `draw`: another identity. The issue is closed only once in its whole life. */
export function owing(
  ticket: Ticket,
  intentions: readonly Intention[],
  { draw, now }: { readonly draw: () => string; readonly now: string },
): Ticket {
  const added = intentions
    .filter(({ type }) => type !== "close" || !ticket.hadToClose)
    .toSorted((one, other) => order[one.type] - order[other.type])
    .map((intention) => newEffect(draw(), intention, { now, readFrom: ticket.commentsReadTo }));
  return {
    ...ticket,
    effects: [...ticket.effects, ...added],
    publications: [...ticket.publications, ...added.filter(isComment).map(({ id }) => id)],
    hadToClose: ticket.hadToClose || added.some(({ intention }) => intention.type === "close"),
  };
}

export const effectOf = ({ effects }: Ticket, id: string): Effect | undefined =>
  effects.find((effect) => effect.id === id);

/** Nothing, if it is not there any more. */
export const withEffect = (ticket: Ticket, effect: Effect): Ticket => ({
  ...ticket,
  effects: ticket.effects.map((one) => (one.id === effect.id ? effect : one)),
});

/** It was confirmed, or no longer counts. It never comes back. */
export const withoutEffect = (ticket: Ticket, id: string): Ticket => ({
  ...ticket,
  effects: ticket.effects.filter((effect) => effect.id !== id),
});

export const withoutEffects = (ticket: Ticket): Ticket => ({ ...ticket, effects: [] });

/** The Factory writes nothing more in it. */
export const isOutOfSource = ({ observation: { item } }: Ticket): boolean =>
  item.kind === "gone" || !item.isInSource;

/** The comment about how the unit ended went out. false also when it never will. */
export const isCancellationShown = (ticket: Ticket, unit: string): boolean =>
  !isOutOfSource(ticket) &&
  !ticket.effects.some(
    ({ intention }) => intention.type === "cancellation" && intention.unit === unit,
  );

/** Nobody announces a Work that already ended. */
export const holds = ({ open }: Ticket, { intention }: Effect): boolean =>
  intention.type !== "claim" || open?.unit === intention.unit;

/** `at`: when the newest one was written. */
export const readTo = (ticket: Ticket, at: string | null): Ticket =>
  at === null ? ticket : { ...ticket, commentsReadTo: at };

/** One step more for each effect that stopped. */
export const tryingAgain = (ticket: Ticket, now: string): Ticket => ({
  ...ticket,
  effects: ticket.effects.map((effect) => askedAgain(effect, now)),
});

/** What no longer counts is due at once, also if it stopped: its step only ends it. */
const nextStepOf = (ticket: Ticket, effect: Effect): string | null =>
  isOutOfSource(ticket) || !holds(ticket, effect) ? effect.steppedAt : effect.nextAt;

const earliest = (instants: readonly (string | null)[]): string | null =>
  instants.filter((instant) => instant !== null).toSorted()[0] ?? null;

/** null: no effect has another step to come. */
export const nextEffectAt = (ticket: Ticket): string | null =>
  earliest(ticket.effects.map((effect) => nextStepOf(ticket, effect)));

/** The effects to step on now, and when the first of the others is. */
export function agendaOf(ticket: Ticket, now: string) {
  const isDue = (effect: Effect) => {
    const next = nextStepOf(ticket, effect);
    // A step that is still to come was recorded before the clock went back.
    return next !== null && (next <= now || effect.steppedAt > now);
  };
  const others = ticket.effects.filter((effect) => !isDue(effect));
  return {
    due: ticket.effects.filter(isDue),
    next: earliest(others.map((effect) => nextStepOf(ticket, effect))),
  };
}
