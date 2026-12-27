import { execFileSync } from "node:child_process";
import {
  cpSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

const realRoot = resolve(import.meta.dirname, "../..");

const folders: string[] = [];
// Not an `after` hook: outside a group, Node runs it between two awaited tests.
process.on("exit", () => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/**
 * For the tests. A repository with these files, committed as `origin/main`, and the tools and the
 * configuration of this one. It has no remote, so nothing can be fetched.
 */
export function temporaryRepository(files: Readonly<Record<string, string>> = {}) {
  const root = mkdtempSync(join(tmpdir(), "repository-"));
  folders.push(root);
  for (const file of [".gitignore", ".oxlintrc.json", "package.json", "tsconfig.base.json"]) {
    cpSync(join(realRoot, file), join(root, file));
  }
  symlinkSync(join(realRoot, "node_modules"), join(root, "node_modules"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  const commit = (message = "test: x") => {
    git("add", "--all");
    git("commit", "--quiet", "--no-gpg-sign", "--allow-empty", "--message", message);
  };
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  for (const [file, text] of Object.entries(files)) write(file, text);
  git("init", "--quiet", "--initial-branch=main");
  commit();
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  return { root, git, commit, write };
}

/** The folder of an assembly with these files, which sees the Cucumber of this package. */
export function temporaryAssembly(files: Readonly<Record<string, string>>): string {
  const folder = "packages/assembly";
  const planted = Object.entries(files).map(([file, text]) => [`${folder}/${file}`, text]);
  const { root } = temporaryRepository({
    [`${folder}/package.json`]: '{ "type": "module" }\n',
    ...Object.fromEntries(planted),
  });
  symlinkSync(join(import.meta.dirname, "node_modules"), join(root, folder, "node_modules"));
  return join(root, folder);
}

/** What `npm ci` does for the parts of a repository: each one only sees the ones that it declares. */
export function linkParts(root: string): void {
  for (const file of globSync("packages/*/package.json", { cwd: root })) {
    const { dependencies = {} } = JSON.parse(readFileSync(join(root, file), "utf8"));
    for (const name of Object.keys(dependencies)) {
      const target = join(root, name.replace("@factory/", "packages/"));
      const link = join(root, dirname(file), "node_modules", name);
      if (!name.startsWith("@factory/")) continue;
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(relative(dirname(link), target), link);
    }
  }
}
