import { mkdir, readdir, realpath, unlink } from "node:fs/promises";
import { join, sep } from "node:path";
import type { ChangeAroundActivity } from "../../api/change-around-activity.ts";

/** The code of one commit, as the agent process sees it: Pi and Claude Code read it there, and nobody changes it. */
export async function copyOfCode(
  change: ChangeAroundActivity,
  request: Parameters<ChangeAroundActivity["copyCode"]>[0],
): ReturnType<ChangeAroundActivity["copyCode"]> {
  const answer = await change.copyCode(request);
  if (answer.kind === "inconclusive") return answer;
  await removeLinksOut(Buffer.from(request.into), await realpath(request.into));
  // Without it, Claude Code tells the model that there is no repository.
  await mkdir(join(request.into, ".git"));
  return answer;
}

/** The agent process also sees the login: there, a link to it would give the token to the model. */
async function removeLinksOut(folder: Buffer, copy: string): Promise<void> {
  // In bytes: as text, a name that is not UTF-8 would be the one of nothing, or of another file.
  for (const entry of await readdir(folder, { withFileTypes: true, encoding: "buffer" })) {
    const path = Buffer.concat([folder, Buffer.from(sep), entry.name]);
    if (entry.isDirectory()) await removeLinksOut(path, copy);
    if (entry.isSymbolicLink() && !(await leadsInto(copy, path))) await unlink(path);
  }
}

async function leadsInto(copy: string, link: Buffer): Promise<boolean> {
  try {
    return `${await realpath(link)}${sep}`.startsWith(`${copy}${sep}`);
  } catch {
    // It leads nowhere in this machine. In the agent process, it may lead to the login.
    return false;
  }
}
