import type { Contracts, Reply } from "./types.ts";
import { replyToReference } from "./work-replies.ts";

const identity = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// On GitHub, nothing else is part of a name.
const ofTicket = String.raw`(?:https://github\.com/[\w.-]+/[\w.-]+/issues/|[\w.-]+/[\w.-]+#)[1-9]\d*`;
export const ticketForm = new RegExp(`^${ofTicket}$`, "i");

export const workReference = {
  name: "<trabalho>",
  form: new RegExp(`${identity.source}|^${ofTicket}(?: w[1-9]\\d*)?$`, "i"),
  what: "um Trabalho. Use o Ticket e, se quiser, o número do Trabalho, como `acme/app#41 w2`, ou o UUID.",
} as const;

/** `typed`: as in `workReference`. `ask`: with the unit. */
export async function withUnit(
  { unitReference }: Contracts,
  typed: string,
  ask: (unit: string) => Promise<Reply>,
): Promise<Reply> {
  // It also serves when the records that know the ticket do not open.
  if (identity.test(typed)) return await ask(typed.toLowerCase());
  const [ticket, cycle = null] = typed.split(" ") as [string, string?];
  const number = cycle === null ? null : Number(cycle.slice(1));
  const answer = await unitReference.work({ ticket, cycle: number });
  return answer.kind === "found"
    ? await ask(answer.unit)
    : replyToReference(answer.kind, ticket, cycle);
}
