import { execFileSync } from "node:child_process";
import { chmod, mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inspect } from "node:util";
import type { Log } from "@factory/shared/log";
import { expect, test, vi } from "vitest";
import { credentialFilesIn } from "../../src/adapters/credential-files.ts";
import { temporaryFolder } from "../folder.ts";

test("only a private file gives its key, and the others say why in the log, without it", async (t) => {
  const folder = await temporaryFolder(t);
  const logged: Parameters<Log>[0][] = [];
  const files = credentialFilesIn(folder, (entry) => void logged.push(entry));
  for (const [name, mode] of [
    ["private", 0o600],
    ["shared", 0o640],
    ["closed", 0o000],
  ] as const) {
    await writeFile(join(folder, name), "marked-key\n");
    await chmod(join(folder, name), mode);
  }
  await symlink(join(folder, "private"), join(folder, "link"));

  expect(await files.key("private")).toBe("marked-key\n");
  expect(logged).toEqual([]);
  for (const reference of ["shared", "closed", "link", "none"]) {
    expect(await files.key(reference)).toBeNull();
  }
  expect(logged).toMatchObject([
    { code: "key-not-read", reference: "shared", kind: "not-private" },
    { reference: "closed", kind: "unreadable", reason: expect.stringContaining("EACCES") },
    { reference: "link", kind: "not-private" },
    { reference: "none", kind: "missing" },
  ]);
  expect(JSON.stringify(logged)).not.toContain("marked-key");
});

test("only what is private, a file or a folder, has a path to give, and nothing inside is read", async (t) => {
  const folder = await temporaryFolder(t);
  const logged: Parameters<Log>[0][] = [];
  const files = credentialFilesIn(folder, (entry) => void logged.push(entry));
  const at = (name: string) => join(folder, name);
  for (const [name, mode] of [
    ["file", 0o600],
    ["file-of-group", 0o640],
    ["file-of-all", 0o604],
  ] as const) {
    await writeFile(at(name), "marked-key");
    await chmod(at(name), mode);
  }
  for (const [name, mode] of [
    ["folder", 0o700],
    ["folder-of-group", 0o750],
    ["folder-of-all", 0o701],
  ] as const) {
    await mkdir(at(name));
    await chmod(at(name), mode);
  }
  await symlink(at("file"), at("link-to-file"));
  await symlink(at("folder"), at("link-to-folder"));
  execFileSync("mkfifo", ["-m", "600", at("pipe")]);

  expect(await files.pathOf("file")).toBe(at("file"));
  expect(await files.pathOf("folder")).toBe(at("folder"));
  expect(logged).toEqual([]);
  const others = [
    "file-of-group",
    "file-of-all",
    "folder-of-group",
    "folder-of-all",
    "link-to-file",
    "link-to-folder",
    "pipe",
  ];
  for (const reference of [...others, "none"]) expect(await files.pathOf(reference)).toBeNull();
  expect(logged).toMatchObject([
    ...others.map((reference) => ({
      code: "credential-not-granted",
      reference,
      kind: "not-private",
    })),
    { code: "credential-not-granted", reference: "none", error: { code: "ENOENT" } },
  ]);
  expect(inspect(logged)).not.toContain("marked-key");
});

test("what is of another user has no path to give", async (t) => {
  const folder = await temporaryFolder(t);
  await writeFile(join(folder, "file"), "marked-key", { mode: 0o600 });
  const files = credentialFilesIn(folder, () => {});
  // A test cannot give a file to another user: it is the Factory that becomes another one.
  const user = vi.spyOn(process, "geteuid").mockReturnValue(process.geteuid!() + 1);
  t.onTestFinished(() => user.mockRestore());
  expect(await files.pathOf("file")).toBeNull();
});
