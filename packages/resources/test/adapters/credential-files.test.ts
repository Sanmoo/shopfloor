import { chmod, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Log } from "@factory/shared/log";
import { expect, test } from "vitest";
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
