import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { openSessionStore } from "../../src/adapters/session-store.ts";

test("a session that goes away while it is copied is a defect, and not a folder that is missing", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "sessions-"));
  t.onTestFinished(() => rm(folder, { recursive: true }));
  const store = await openSessionStore(join(folder, "contents"));
  await expect(store.copy("digest-1", join(folder, "copy"))).rejects.toThrow("ENOENT");
  expect(await readdir(folder)).toEqual(["contents"]);
});
