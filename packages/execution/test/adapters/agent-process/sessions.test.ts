import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { agentSessions } from "../../../src/adapters/agent-process/sessions.ts";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "sessions-"));
});
afterEach(() => rm(directory, { recursive: true }));

const pathOf = (name: string) => join(directory, "agents/i1/sessions", name);

test("lists what a process left: the one of the activity and one for each delegation", async () => {
  for (const name of ["activity/session.jsonl", "d1/2026_a.jsonl", "d1/notes.txt"]) {
    await mkdir(dirname(pathOf(name)), { recursive: true });
    await writeFile(pathOf(name), "");
  }
  const left = await agentSessions(directory).left("i1");
  expect(left.toSorted((one, other) => one.path.localeCompare(other.path))).toEqual([
    { delegation: null, path: pathOf("activity/session.jsonl") },
    { delegation: "d1", path: pathOf("d1/2026_a.jsonl") },
  ]);
});

test("does not follow a link that the agent left", async () => {
  const outside = join(directory, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "talk.jsonl"), "");
  await mkdir(pathOf("activity"), { recursive: true });
  await symlink(outside, pathOf("d1"));
  await symlink(join(outside, "talk.jsonl"), pathOf("activity/session.jsonl"));
  expect(await agentSessions(directory).left("i1")).toEqual([]);
});

test("an invocation whose process never existed left nothing", async () => {
  expect(await agentSessions(directory).left("i1")).toEqual([]);
});

test("a folder that cannot be read is not an empty one", async () => {
  await mkdir(join(directory, "agents/i1"), { recursive: true });
  await writeFile(pathOf(""), "");
  await expect(agentSessions(directory).left("i1")).rejects.toThrow("ENOTDIR");
});

test("reads the messages of a session", async () => {
  const path = join(directory, "copy.jsonl");
  await copyFile(new URL("../../samples/session.jsonl", import.meta.url), path);
  const read = await agentSessions(directory).messages(path);
  expect(read.kind === "read" && read.messages[0]).toMatchObject({ costMicroUsd: 4096 });
});
