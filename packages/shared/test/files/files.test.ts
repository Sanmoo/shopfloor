import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import type * as promises from "node:fs/promises";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openContentStore, readPrivateFile, writeDurably } from "../../src/files/index.ts";

// The real disk, whose process may fall: from the step `fallsAt` on, nothing else reaches it.
const disk = vi.hoisted(() => ({
  isWatched: false,
  fallsAt: Number.POSITIVE_INFINITY,
  steps: [] as string[],
  fall: new Error("the process fell"),
  beforeSync: () => {},
  async step<T>(name: string, run: () => Promise<T>, atFall = async () => {}): Promise<T> {
    if (!disk.isWatched) return run();
    if (disk.steps.length === disk.fallsAt) {
      await atFall();
      throw disk.fall;
    }
    disk.steps.push(name);
    return run();
  },
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof promises>();
  const mocked: Partial<typeof promises> = {
    open: (path, flags, mode) =>
      disk.step("open", async () => {
        const file = await real.open(path, flags, mode);
        const write = file.writeFile.bind(file);
        const sync = file.sync.bind(file);
        file.writeFile = (content, options) =>
          disk.step(
            "write",
            () => write(content, options),
            // It falls in the middle of the content.
            () => write("ne"),
          );
        file.sync = () =>
          disk.step("sync", () => {
            disk.beforeSync();
            return sync();
          });
        return file;
      }),
    rename: (from, to) => disk.step("rename", () => real.rename(from, to)),
    rm: (path, options) => disk.step("rm", () => real.rm(path, options)),
  };
  return { ...real, ...mocked };
});

const everyStep = ["open", "write", "sync", "rename", "open", "sync"];

/** Runs `work` until the step `fallsAt`, and answers the steps that happened. */
async function runUntil(fallsAt: number, work: () => Promise<unknown>): Promise<string[]> {
  Object.assign(disk, { isWatched: true, fallsAt, steps: [] });
  try {
    await work();
  } catch (error) {
    if (error !== disk.fall) throw error;
  } finally {
    disk.isWatched = false;
  }
  return disk.steps;
}

const sha256 = (content: string) => createHash("sha256").update(content).digest("hex");

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "files-"));
});
afterEach(async () => {
  await rm(folder, { recursive: true });
});

test("writeDurably syncs the content before the rename, and the folder after it", async () => {
  const path = join(folder, "file");

  expect(await runUntil(Number.POSITIVE_INFINITY, () => writeDurably(path, "new"))).toEqual(
    everyStep,
  );
  expect(await readFile(path, "utf8")).toBe("new");
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect(await readdir(folder)).toEqual(["file"]);
});

test.each(everyStep.map((name, step) => ({ name, step })))(
  "writeDurably that falls at step $step, $name, leaves the old file or the new one",
  async ({ step }) => {
    const path = join(folder, "file");
    await writeDurably(path, "old");
    const steps = await runUntil(step, () => writeDurably(path, "new"));

    expect(steps).toEqual(everyStep.slice(0, step));
    expect(await readFile(path, "utf8")).toBe(step <= everyStep.indexOf("rename") ? "old" : "new");
  },
);

test("writeDurably that fails leaves no temporary file", async () => {
  await mkdir(join(folder, "busy"));

  await expect(writeDurably(join(folder, "busy"), "new")).rejects.toThrow("EISDIR");
  expect(await readdir(folder)).toEqual(["busy"]);
});

test("add keeps bytes or a file, under the SHA-256 of the content", async () => {
  const directory = join(folder, "contents");
  const store = await openContentStore(directory);
  const path = join(folder, "source");
  await writeFile(path, "from a file");

  let digest = "";
  expect(
    await runUntil(Number.POSITIVE_INFINITY, async () => (digest = await store.add({ path }))),
  ).toEqual(everyStep);
  expect(digest).toBe(sha256("from a file"));
  expect(await readFile(store.pathOf(digest), "utf8")).toBe("from a file");
  expect(await store.add(Buffer.from("bytes"))).toBe(sha256("bytes"));
  expect((await stat(directory)).mode & 0o777).toBe(0o700);
  expect((await stat(store.pathOf(digest))).mode & 0o777).toBe(0o600);
});

test.each(everyStep.map((name, step) => ({ name, step })))(
  "add that falls at step $step, $name, leaves the whole content or none",
  async ({ step }) => {
    const store = await openContentStore(folder);
    const digest = sha256("new");
    const steps = await runUntil(step, () => store.add(Buffer.from("new")));
    const isKept = step > everyStep.indexOf("rename");

    expect(steps).toEqual(everyStep.slice(0, step));
    expect(await store.intact(digest)).toBe(isKept);
    // The recovery removes what was left halfway.
    const recovered = await openContentStore(folder);
    await recovered.keepOnly(new Set([digest]));
    expect(await readdir(folder)).toEqual(isKept ? [digest] : []);
  },
);

test("a source that changes during add does not change what was kept", async () => {
  const store = await openContentStore(folder);
  const source = Buffer.from("before");
  // The copy is already written, and nobody read it back yet.
  disk.beforeSync = () => source.write("after!");
  const digest = await store.add(source);
  disk.beforeSync = () => {};

  expect(source.toString()).toBe("after!");
  expect(digest).toBe(sha256("before"));
  expect(await store.intact(digest)).toBe(true);
});

test("intact refuses one changed byte and a missing file, and tells any other failure", async () => {
  const store = await openContentStore(folder);
  const digest = await store.add(Buffer.from("content"));
  expect(await store.intact(digest)).toBe(true);

  await writeFile(store.pathOf(digest), "c0ntent");
  expect(await store.intact(digest)).toBe(false);

  await store.remove(digest);
  await store.remove(digest);
  expect(await store.intact(digest)).toBe(false);

  await mkdir(store.pathOf(digest));
  await expect(store.intact(digest)).rejects.toThrow("EISDIR");
});

test("keepOnly removes what the database does not mention", async () => {
  const store = await openContentStore(folder);
  const kept = await store.add(Buffer.from("kept"));
  await store.add(Buffer.from("forgotten"));
  await store.keepOnly(new Set([kept]));

  expect(await readdir(folder)).toEqual([kept]);
});

test("readPrivateFile reads only a private file, and never shows what it refused", async () => {
  const path = join(folder, "key");
  await writeFile(path, "the key", { mode: 0o600 });
  expect(await readPrivateFile(path)).toEqual({ kind: "read", content: "the key" });

  expect(await readPrivateFile(join(folder, "absent"))).toEqual({ kind: "missing" });
  expect(await readPrivateFile(folder)).toEqual({ kind: "not-private" });

  await symlink(path, join(folder, "link"));
  expect(await readPrivateFile(join(folder, "link"))).toEqual({ kind: "not-private" });

  const user = vi.spyOn(process, "geteuid").mockReturnValue((await stat(path)).uid + 1);
  expect(await readPrivateFile(path)).toEqual({ kind: "not-private" });
  user.mockRestore();

  await chmod(path, 0o640);
  expect(await readPrivateFile(path)).toEqual({ kind: "not-private" });
  await chmod(path, 0o604);
  expect(await readPrivateFile(path)).toEqual({ kind: "not-private" });

  execFileSync("mkfifo", ["-m", "600", join(folder, "pipe")]);
  expect(await readPrivateFile(join(folder, "pipe"))).toEqual({ kind: "not-private" });

  await chmod(path, 0o000);
  expect(await readPrivateFile(path)).toEqual({
    kind: "unreadable",
    reason: expect.stringContaining("EACCES") as string,
  });
});
