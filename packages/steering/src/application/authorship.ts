import { type Authorship, changedAfter } from "../domain/ticket/authorship.ts";
import { type Outcome, outdated } from "../domain/ticket/entry.ts";
import type { Refusal } from "../domain/trouble.ts";
import type { teamOf } from "./team.ts";

/** Whether somebody who is not of the team changed the text after the label was put: who put it did not see what is there. null: nobody did. */
export async function changeIn(
  authorship: Authorship,
  label: string,
  isOfTeam: ReturnType<typeof teamOf>,
): Promise<Outcome | Refusal | null> {
  const people = changedAfter(authorship, label);
  if (people?.length === 0) return null;
  // Besides who opened it, only the team, and the programs that it installed, can change the text.
  const opener = await isOfTeam(authorship.openedBy);
  if (opener !== false) return opener === true ? null : opener;
  if (people === null) return outdated(null, label);
  for (const person of people) {
    const answer = await isOfTeam(person);
    if (answer !== true) return answer === false ? outdated(person.author, label) : answer;
  }
  return null;
}
