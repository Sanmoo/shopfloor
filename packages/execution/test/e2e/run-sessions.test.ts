import {
  appendFile,
  chmod,
  mkdir,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { expect, type TestContext, test } from "vitest";
import { runSessionsContractTests, runSessionsStandIn } from "../../api-test/run-sessions.ts";
import { delegation, invocation, occurrence } from "../invocation.ts";
import { started } from "../started.ts";
import { executionFor } from "./execution.ts";

const activity = { session: "019438a1-0000-7000-8000-0000000000c1", content: "of the activity" };
const ofDelegation = { session: "019438a1-0000-7000-8000-0000000000d1", content: "of the other" };

runSessionsContractTests("stand-in", async () => {
  const sessions = runSessionsStandIn();
  sessions.folders.add("/copies");
  for (const { session, content } of [activity, ofDelegation])
    sessions.kept.set(session, { content });
  return {
    sessions,
    activity,
    delegation: ofDelegation,
    folder: "/copies",
    read: async (path) => sessions.files.get(path),
    write: async (path, content) => void sessions.files.set(path, content),
    forbid: async () => void sessions.closed.add("/copies"),
    spoil: async (code) => void sessions.kept.set(activity.session, { code }),
  };
});

/** `r1` with the two sessions, and a folder where to copy them. */
async function keeping(t: TestContext) {
  const place = await executionFor(t);
  const { directory, keepSession, runs } = place;
  const kept = await keepSession(activity.session, activity.content);
  const other = await keepSession(ofDelegation.session, ofDelegation.content);
  runs.create("r1", {
    ...started,
    occurrences: [occurrence({ session: kept })],
    invocations: [invocation({ delegations: [delegation({ session: other })] })],
  });
  const folder = join(directory, "copies");
  await mkdir(folder);
  return { ...place, folder, file: join(directory, "contents", kept.digest) };
}

runSessionsContractTests("real", async (t) => {
  const { module, folder, file } = await keeping(t);
  const spoils = {
    "session-missing": () => rm(file),
    "session-altered": () => appendFile(file, "x"),
    async "session-unreadable"() {
      await rm(file);
      await mkdir(file);
    },
  };
  return {
    sessions: module().runSessions,
    activity,
    delegation: ofDelegation,
    folder,
    read: (path) => readFile(path, "utf8").catch(() => undefined),
    write: (path, content) => writeFile(path, content),
    async forbid() {
      await chmod(folder, 0o500);
      t.onTestFinished(() => chmod(folder, 0o700));
    },
    spoil: (code) => spoils[code](),
  };
});

test("nobody knows where the session of a damaged record is", async (t) => {
  const { module, folder, damage, database } = await keeping(t);
  const copy = () =>
    module().runSessions.copy({ session: activity.session, into: join(folder, "copy.jsonl") });
  const half = `{"session":"${activity.session}"`;
  database.transaction((db) => db.run("UPDATE runs SET document = ?", half));
  expect(await copy()).toEqual({ kind: "unavailable", code: "session-unreadable" });
  damage("r1");
  expect(await copy()).toEqual({ kind: "unavailable", code: "session-missing" });
});

test("a link to nothing is already something: nobody writes where it points", async (t) => {
  const { module, folder } = await keeping(t);
  const into = join(folder, "link");
  await symlink(join(folder, "elsewhere"), into);
  const { session } = activity;
  expect(await module().runSessions.copy({ session, into })).toEqual({ kind: "file-exists" });
  expect(await readdir(folder)).toEqual(["link"]);
});

test("a path that is not absolute is a defect: it would go to a folder of the Controller", async (t) => {
  const { module } = await keeping(t);
  const { session } = activity;
  await expect(module().runSessions.copy({ session, into: "copy.jsonl" })).rejects.toThrow(
    "copy.jsonl is not an absolute path",
  );
});
