import type { Checked } from "../commands/given.ts";
import { effectDone, effectDropped, effectName, effectNotYet } from "../texts/check.ts";
import { type Effect, isStopped, mayAppear } from "./effect.ts";
import { effectOf, isOutOfSource } from "./effects.ts";
import type { Ticket } from "./ticket.ts";

/** Every one that the Factory does not try any more by itself. */
export const stoppedIn = ({ effects, notices }: Ticket): readonly Checked[] =>
  effects.filter(isStopped).map((effect) => {
    const notice = notices.open.find(({ id }) => id === effect.id)?.number ?? null;
    const name = effectName(effect, notice);
    return { kind: "effect", effect: effect.id, name };
  });

/** What came of the step that was asked for. null: it is still to end. */
export function effectSaid(
  ticket: Ticket,
  { effect: id, name }: Extract<Checked, { readonly kind: "effect" }>,
  now: string,
): string | null {
  const effect: Effect | undefined = effectOf(ticket, id);
  if (effect === undefined) return isOutOfSource(ticket) ? effectDropped(name) : effectDone(name);
  if (effect.nextAt !== null) return null;
  return effectNotYet(name, { refusal: effect.refusal, isRecent: mayAppear(effect, now) });
}
