import type { WrittenComment } from "../domain/ticket/request.ts";
import type { Refusal } from "../domain/trouble.ts";
import type { Tracker } from "./ports.ts";

type Person = Pick<WrittenComment, "author" | "isPerson" | "association">;

/** Says who may write in a repository: only they tell the Factory what to do. It asks once for each person, and what it returns remembers the answers: it serves one reading. */
export function teamOf(
  tracker: Pick<Tracker, "readAccess">,
  place: Omit<Parameters<Tracker["readAccess"]>[0], "login">,
): (person: Person) => Promise<boolean | Refusal> {
  const answers = new Map<string, boolean>();
  return async ({ author, isPerson, association }) => {
    if (!isPerson) return false;
    if (association === "OWNER") return true;
    const answer = answers.get(author);
    if (answer !== undefined) return answer;
    const access = await tracker.readAccess({ ...place, login: author });
    if (access.kind !== "read") return access;
    answers.set(author, access.mayWrite);
    return access.mayWrite;
  };
}

/** Without the answer for one of them, there is none: a doubt leaves no comment out. */
export async function judge<Comment extends Person>(
  comments: readonly Comment[],
  isOfTeam: ReturnType<typeof teamOf>,
): Promise<readonly (Comment & { readonly isOfTeam: boolean })[] | Refusal> {
  const judged: (Comment & { readonly isOfTeam: boolean })[] = [];
  for (const comment of comments) {
    const answer = await isOfTeam(comment);
    if (typeof answer !== "boolean") return answer;
    judged.push({ ...comment, isOfTeam: answer });
  }
  return judged;
}
