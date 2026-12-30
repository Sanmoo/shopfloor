import { appendFile, readFile, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runCommand } from "@factory/shared/command";
import { expect, test } from "vitest";
import { tar, type TarEntry } from "../../src/adapters/tar.ts";
import { temporaryFolder } from "../folder.ts";

const text = (content: string) => new TextEncoder().encode(content);
const file = (path: string, content: string, isExecutable = false): TarEntry => ({
  path,
  content: [text(content)],
  bytes: text(content).length,
  isExecutable,
});

/** What the `tar` of this machine finds. */
async function list(archive: string): Promise<string[]> {
  const outcome = await runCommand({
    file: "tar",
    args: ["--list", "--verbose", "--utc", "--quoting-style=literal", "--file", archive],
    cwd: "/",
    env: { LANG: "C.UTF-8" },
    timeoutSeconds: 10,
    maxOutputBytes: 100_000,
  });
  if (outcome.kind !== "exited") throw new Error(outcome.kind);
  expect([outcome.code, outcome.stderr]).toEqual([0, ""]);
  return Buffer.from(outcome.stdout).toString().trimEnd().split("\n");
}
const line = (mode: string, bytes: number, path: string) =>
  expect.stringMatching(new RegExp(`^${mode} 0/0 +${bytes} 1970-01-01 00:00 ${path}$`));

test("folders and files, with their modes, and a path of any length", async (t) => {
  const archive = join(await temporaryFolder(t), "archive");
  // The record of each one has a length of its own, and the length counts its digits.
  const lengths = [100, 101, ...Array.from({ length: 12 }, (_, index) => 985 + index), 1024];
  const paths = lengths.map((length) => `ação/${"a/".repeat(length)}`.slice(0, length - 3) + "é");
  const entries = [
    { path: "ação", content: null },
    file("ação/run", "#!/bin/sh", true),
    file("ação/empty", ""),
    ...paths.map((path) => file(path, "x".repeat(513))),
  ];
  await writeFile(archive, tar(entries));
  // Its end, which many programs do without.
  const end = (await readFile(archive)).subarray(-1024 - 511);
  expect(end.equals(Buffer.alloc(1024 + 511))).toBe(true);
  expect(await list(archive)).toEqual([
    line("drwxr-xr-x", 0, "ação/?"),
    line("-rwxr-xr-x", 9, "ação/run"),
    line("-rw-r--r--", 0, "ação/empty"),
    ...paths.map((path) => line("-rw-r--r--", 513, path)),
  ]);
});

test("a file of 8 GiB, whose size does not fit in the header", async (t) => {
  const archive = join(await temporaryFolder(t), "archive");
  const bytes = 8 ** 11;
  const large = tar([{ path: "large", content: [], bytes, isExecutable: false }]);
  const headers: Uint8Array[] = [];
  const written = async () => {
    for await (const chunk of large) headers.push(chunk);
  };
  // Nothing comes after a content that is not the one that was said.
  await expect(written()).rejects.toThrow("large changed while it was read");
  await writeFile(archive, headers);
  const start = headers.reduce((total, { length }) => total + length, 0);
  await truncate(archive, start + bytes);
  await appendFile(archive, new Uint8Array(1024));
  expect(await list(archive)).toEqual([line("-rw-r--r--", bytes, "large")]);
});
