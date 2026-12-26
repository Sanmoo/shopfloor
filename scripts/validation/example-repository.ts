import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { selectParts } from "./select.ts";

const repositoryRoot = resolve(import.meta.dirname, "../..");
const base = "origin/main";

const folders: string[] = [];
// Not an `after` hook: outside a group, Node runs it between two awaited tests.
process.on("exit", () => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/**
 * A copy of the example tree, with the configuration of this repository and the planted files,
 * committed as `origin/main`. It has no remote, so nothing can be fetched.
 */
export function exampleRepository(planted: Readonly<Record<string, string>> = {}) {
  const root = mkdtempSync(join(tmpdir(), "example-"));
  folders.push(root);
  cpSync(join(import.meta.dirname, "example"), root, { recursive: true });
  for (const file of [".gitignore", ".oxlintrc.json", "package.json", "tsconfig.base.json"]) {
    cpSync(join(repositoryRoot, file), join(root, file));
  }
  symlinkSync(join(repositoryRoot, "node_modules"), join(root, "node_modules"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  const commit = () => {
    git("add", "--all");
    git("commit", "--quiet", "--no-gpg-sign", "--message", "x");
  };
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  /** Appends a blank line, which creates the file when it is not there. */
  const change = (...files: string[]) => {
    for (const file of files) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      appendFileSync(join(root, file), "\n");
    }
  };
  for (const [file, text] of Object.entries(planted)) write(file, text);
  git("init", "--quiet", "--initial-branch=main");
  commit();
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  return { root, git, commit, write, change, select: (from = base) => selectParts(from, root) };
}
