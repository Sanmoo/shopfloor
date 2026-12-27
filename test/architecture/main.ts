import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { API } from "typescript/sync";
import { accusations } from "./limits.ts";
import { readTree } from "./tree.ts";

// Everything that the limits of the architecture refuse in the repository where it is called.
const root = process.cwd();
using api = new API();
const found = accusations(readTree(api, root, repositoryFiles()));
for (const { file, rule, reason } of found) console.log(`- ${file}: ${reason} (${rule})`);
if (found.length > 0) process.exitCode = 1;

/** Every file of the working tree that Git does not ignore. */
function repositoryFiles(): readonly string[] {
  const args = ["ls-files", "--cached", "--others", "--exclude-standard", "-z"];
  const output = execFileSync("git", args, { encoding: "utf8" });
  // A deleted file stays in the list until its removal is staged, and one in conflict comes many times.
  const files = new Set(output.split("\0").filter((file) => file !== ""));
  return [...files].filter((file) => existsSync(file)).toSorted();
}
