import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { transfersIn } from "../../src/adapters/transfers.ts";
import { temporaryFolder } from "../folder.ts";

test("what fails in the middle leaves nothing behind, and says why", async (t) => {
  const folder = await temporaryFolder(t);
  const transfers = transfersIn(folder);
  const failing = transfers.using(async (path) => {
    await writeFile(path, "half");
    throw new Error("the disk");
  });
  await expect(failing).rejects.toThrow("the disk");
  const missing = transfers.using((path) => transfers.pack(join(folder, "none"), path));
  await expect(missing).rejects.toThrow("ENOENT");
  expect(await readdir(folder)).toEqual([]);

  await mkdir(join(folder, "content"));
  await mkdir(join(folder, "content", "a\nb"));
  await writeFile(join(folder, "content", "a\nb", "c"), "");
  await transfers.using(async (path) => {
    expect(await transfers.pack(join(folder, "content"), path)).toEqual({ kind: "packed" });
  });
});
