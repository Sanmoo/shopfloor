import { type Act, readCommand } from "../domain/commands/command.ts";
import type { WorkAct } from "../domain/commands/given.ts";
import type { Takes } from "../domain/ticket/situation.ts";
import type { Ticket } from "../domain/ticket/ticket.ts";
import type { Work } from "../domain/work/work.ts";
import { isTakenInStop } from "./commands.ts";
import type { createControl } from "./control.ts";

/** What this Release does already: to offer another one would be to offer a defect. */
const isDone = (act: Act): act is WorkAct =>
  act.type !== "check" && act.type !== "discard-notice" && act.type !== "discard-work";

/** More than any limit leaves. */
const most = "100000";

/**
 * Who shows a command asks the same that decides it when it comes, and nothing is recorded: what the team copies is never refused for what was already
 * known. `isHeld`: the Installation is stopping.
 */
export const takesOf =
  (
    control: Pick<ReturnType<typeof createControl>, "foresee">,
    { unit, work, ticket }: { readonly unit: string; readonly work: Work; readonly ticket: Ticket },
    isHeld: boolean,
  ): Takes =>
  (form) => {
    const reading = readCommand(form.replaceAll("<n>", most));
    if (reading.kind !== "read" || !isDone(reading.act)) return false;
    const { act } = reading;
    if (isHeld && !isTakenInStop(ticket, { kind: "read", act })) return false;
    const answer = control.foresee(unit, work, act, ticket);
    return answer === "pending" || answer.kind !== "refused";
  };
