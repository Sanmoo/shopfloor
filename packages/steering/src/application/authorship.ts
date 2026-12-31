import { type Authorship, changedAfter } from "../domain/ticket/authorship.ts";
import { type Outcome, outdated } from "../domain/ticket/entry.ts";
import type { Refusal } from "../domain/trouble.ts";
import type { teamOf } from "./team.ts";

/** Who opened the ticket, when they are not of the team. Or why it does not enter: somebody else than the team changed the text after the label was put, and who put it did not see what is there. */
export async function outsiderIn(
  authorship: Authorship,
  label: string,
  isOfTeam: ReturnType<typeof teamOf>,
): Promise<{ readonly outsider: string | null } | Outcome | Refusal> {
  const { openedBy } = authorship;
  const isOpenedByTeam = await isOfTeam(openedBy);
  if (typeof isOpenedByTeam !== "boolean") return isOpenedByTeam;
  // Besides who opened it, only the team, and the programs that it installed, can change the text.
  if (isOpenedByTeam) return { outsider: null };
  const people = changedAfter(authorship, label);
  if (people === null) return outdated(null, label);
  for (const person of people) {
    const answer = await isOfTeam(person);
    if (answer !== true) return answer === false ? outdated(person.author, label) : answer;
  }
  return { outsider: openedBy.author };
}
