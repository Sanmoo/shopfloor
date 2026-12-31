import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { openSessionStore } from "../../src/adapters/session-store.ts";

test("a session that goes away while it is copied is not a folder that is missing", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "sessions-"));
  t.onTestFinished(() => rm(folder, { recursive: true }));
  const store = await openSessionStore(join(folder, "contents"));
  expect(await store.copy("digest-1", join(folder, "copy"))).toBe("missing");
  expect(await readdir(folder)).toEqual(["contents"]);
});

test("what nobody foresees is thrown", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "sessions-"));
  t.onTestFinished(() => rm(folder, { recursive: true }));
  const store = await openSessionStore(join(folder, "contents"));
  await writeFile(join(folder, "left"), "one");
  const digest = await store.add({ path: join(folder, "left") });
  await expect(store.copy(digest, join(folder, "a".repeat(300)))).rejects.toThrow("ENAMETOOLONG");
});
