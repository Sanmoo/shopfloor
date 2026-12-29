import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { parseArgs } from "node:util";

/** Of the Release that the command line names, in `--version=0.1.0`. */
export const version = parseArgs({ options: { version: { type: "string" } } }).values.version ?? "";
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("Diga a versão, com três números: `--version=0.1.0`.");
  process.exit(1);
}

export const repository = join(import.meta.dirname, "../..");
export const dist = join(repository, "dist");
export const archive = `factory-${version}.tar.gz`;

/** What Git has here. */
export const files = execFileSync("git", ["ls-files", "-z"], { cwd: repository, encoding: "utf8" })
  .split("\0")
  .slice(0, -1);
