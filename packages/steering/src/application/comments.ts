import type { WrittenComment } from "../domain/ticket/request.ts";
import type { Refusal } from "../domain/trouble.ts";
import type { Tracker } from "./ports.ts";

type Place = Omit<Parameters<Tracker["readComments"]>[0], "from" | "page">;
const mostReadings = 3;

async function readPages(tracker: Tracker, place: Place): Promise<WrittenComment[] | Refusal> {
  const all: WrittenComment[] = [];
  for (let page = 1; ; page += 1) {
    const read = await tracker.readComments({ ...place, from: null, page });
    if (read.kind !== "read") return read;
    all.push(...read.comments);
    if (!read.hasMore) return all;
  }
}

/** Every comment of an issue that had `comments`, up to `lastComment`. The ones that are written meanwhile may come too. */
export async function readAllComments(
  tracker: Tracker,
  place: Place,
  { comments, lastComment }: { readonly comments: number; readonly lastComment: number },
): Promise<readonly WrittenComment[] | Refusal> {
  let before = "";
  for (let reading = 0; reading < mostReadings; reading += 1) {
    const all = await readPages(tracker, place);
    if (!Array.isArray(all)) return all;
    // Without the newest one, the list is late or somebody deleted it: the next evaluation shows which.
    // Who deletes another one moves the rest to the page before, and one of them is not seen. Two equal readings missed none.
    const ids = all.map(({ id }) => id).filter((id) => id <= lastComment);
    const isWhole = ids.length >= comments || ids.join() === before;
    if (isWhole && ids.includes(lastComment)) return all;
    before = ids.join();
  }
  return { kind: "failed", notBefore: null };
}
