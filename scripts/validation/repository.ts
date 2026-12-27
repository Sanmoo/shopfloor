import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/** Every file inside a folder of the working tree that Git does not ignore, by paths from it. */
export function repositoryFiles(folder: string): readonly string[] {
  const args = ["ls-files", "--cached", "--others", "--exclude-standard", "-z"];
  const output = execFileSync("git", args, { cwd: folder, encoding: "utf8" });
  // A deleted file stays in the list until its removal is staged, and one in conflict comes many times.
  const files = new Set(output.split("\0").filter((file) => file !== ""));
  return [...files].filter((file) => existsSync(join(folder, file))).toSorted();
}
