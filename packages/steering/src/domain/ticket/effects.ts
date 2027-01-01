import { cancellationText } from "../texts/cancellation.ts";
import { claimText } from "../texts/claim.ts";
import { leftAtRiskText } from "../texts/left-at-risk.ts";
import { noticeText } from "../texts/notice.ts";
import { assembled } from "../texts/publication.ts";
import { askedAgain, type Effect, type Intention, isComment, newEffect } from "./effect.ts";
import type { Notice } from "./notice.ts";
import { placeIn, type Ticket } from "./ticket.ts";

/** Two of the same decision leave in this order. */
const order: Readonly<Record<Intention["type"], number>> = {
  claim: 0,
  notice: 1,
  "admission-label": 2,
  cancellation: 3,
  "left-at-risk": 4,
  close: 5,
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

/** A reading showed it. `comment`: its identity, or null when it is none. */
export function confirmed(ticket: Ticket, id: string, comment: number | null): Ticket {
  const { notices } = ticket;
  const open = notices.open.map((notice) => (notice.id === id ? { ...notice, comment } : notice));
  return withoutEffect({ ...ticket, notices: { ...notices, open } }, id);
}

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

const noticeOf = ({ notices }: Ticket, { id }: Effect): Notice | undefined =>
  notices.open.find((notice) => notice.id === id);

/** Nobody announces a Work that already ended, nor what does not last any more. */
export function holds(ticket: Ticket, effect: Effect): boolean {
  const { intention } = effect;
  if (intention.type === "notice") return noticeOf(ticket, effect) !== undefined;
  return intention.type !== "claim" || ticket.open?.unit === intention.unit;
}

/** The ones that GitHub still has to have. The next step of the others only ends them. */
export const lastingEffects = (ticket: Ticket): readonly Effect[] =>
  isOutOfSource(ticket) ? [] : ticket.effects.filter((effect) => holds(ticket, effect));

/** What the comment says now. Only of an effect that holds. null: it is not a comment. */
export function bodyOf(ticket: Ticket, effect: Effect): string | null {
  const { id, intention } = effect;
  switch (intention.type) {
    case "claim":
    case "cancellation": {
      const { type, cycle, unit } = intention;
      const text = type === "claim" ? claimText(intention) : cancellationText(intention);
      return assembled({ type, id, number: `w${cycle}`, unit }, text);
    }
    case "left-at-risk": {
      const text = leftAtRiskText(intention, ticket.page.reference);
      return assembled({ type: "notice", id, number: null, unit: null }, text);
    }
    case "notice": {
      const { number, replaces, about } = noticeOf(ticket, effect)!;
      const { text, agent } = noticeText(about.facts, { ...placeIn(ticket), number }, replaces);
      const marker = {
        type: "notice",
        id,
        number: number === null ? null : `a${number}`,
        unit: null,
      };
      return assembled(marker, text, agent);
    }
    case "admission-label":
    case "close":
      return null;
  }
}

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
