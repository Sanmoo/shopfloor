import { chmod, mkdir, readFile, rm, stat, symlink } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { copyTo, openContents, sha256 } from "../../src/adapters/contents.ts";
import { temporaryFolder } from "../folder.ts";

// Only the file system says which error each of these gives.
test.for<{ error: string; damage: (file: string) => Promise<unknown> }>([
  { error: "ENOENT", damage: (file) => rm(file) },
  { error: "EACCES", damage: (file) => chmod(file, 0o000) },
  // A file that gives this error on a disk that works.
  { error: "EIO", damage: (file) => rm(file).then(() => symlink("/proc/self/mem", file)) },
])("a file with $error is damaged, and can be written again", async ({ error, damage }, t) => {
  const contents = await openContents(join(await temporaryFolder(t), "contents"));
  const content = Buffer.from("content");
  const digest = sha256(content);
  await contents.add(content);
  await damage(contents.pathOf(digest));
  await expect(readFile(contents.pathOf(digest))).rejects.toThrow(error);

  expect(await contents.read(digest)).toBe(undefined);
  await contents.add(content);
  expect(await contents.read(digest)).toEqual(content);
});

test("another error is not of a damaged file", async (t) => {
  const contents = await openContents(join(await temporaryFolder(t), "contents"));
  const digest = sha256("content");
  await mkdir(contents.pathOf(digest));
  await expect(contents.read(digest)).rejects.toThrow("EISDIR");
});

test("a copy is closed to everyone else, also the folders it needed", async (t) => {
  const folder = join(await temporaryFolder(t), "scripts");
  await copyTo(join(folder, "run.sh"), Buffer.from("npm test"), true);
  expect((await stat(folder)).mode & 0o777).toBe(0o700);
});
