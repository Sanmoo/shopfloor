import { rm, symlink } from "node:fs/promises";
import { runGit } from "@factory/shared/command";
import { expect, test, vi } from "vitest";
import { commitTo, refsOf } from "../git.ts";
import { engineeringFor, programOf, w1, w2 } from "./engineering.ts";

/** The first digits of the SHA-256 of `main`. */
const main = "refs/targets/0d6e4079e36703eb";
/** For the real `git`, on a busy machine. */
const patience = { timeout: 9_000 };

test("the first copy brings the tip of `main`, and the unit keeps it", async (t) => {
  const place = await engineeringFor(t);
  const { publish, register, module, folderOf, database, run } = place;
  const { a1 } = await publish("acme/shop", 777);
  await register(w1);
  module().start();

  expect(await module().bringTarget(w1)).toEqual({ kind: "kept", commit: a1 });

  expect(await refsOf(folderOf(777))).toEqual([`${main} ${a1}`, `refs/units/${w1}/${a1} ${a1}`]);
  const identity = { number: 777, node: "R_777" };
  expect(database.read.all("SELECT * FROM repositories")).toEqual([
    { ...identity, name: "acme/shop", pending: null },
  ]);
  const [change] = database.read.all("SELECT document FROM changes");
  expect(JSON.parse(String(change!["document"]))).toMatchObject({ identity });
  const fetches = run.mock.calls.flatMap(([command]) =>
    programOf(command) === "fetch" ? [command.timeoutSeconds] : [],
  );
  expect(fetches).toEqual([30 * 60, 4 * 60]);
  await place.expectSound();
});

test("two Works share one copy, and a renamed repository is the same one", async (t) => {
  const place = await engineeringFor(t);
  const { publish, register, module, folderOf, state, provider, run } = place;
  const { path, a1 } = await publish("acme/shop", 777);
  await register(w1);
  await register(w2, "43");
  module().start();
  const bring = (unit: string) => module().bringTarget(unit);

  const kept = { kind: "kept", commit: a1 };
  expect(await Promise.all([bring(w1), bring(w2)])).toEqual([kept, kept]);
  const programs = () => run.mock.calls.map(([command]) => programOf(command));
  expect(programs().filter((program) => program === "init")).toHaveLength(1);

  // Another one takes the old name.
  state.repositories[0]!.name = "acme/store";
  const renamed = await provider.repository("acme/store");
  t.onTestFinished(() => rm(renamed, { recursive: true, force: true }));
  await rm(renamed, { recursive: true });
  await symlink(path, renamed);
  const other = await publish("acme/SHOP", 888);
  const a2 = await commitTo(path, "refs/heads/main", "a2");
  expect(other.a1).not.toBe(a2);

  expect(await bring(w1)).toEqual({ kind: "kept", commit: a2 });
  expect(await refsOf(folderOf(777))).toEqual([
    `${main} ${a2}`,
    `refs/units/${w2}/${a1} ${a1}`,
    `refs/units/${w1}/${a1} ${a1}`,
    `refs/units/${w1}/${a2} ${a2}`,
  ]);
  expect(programs().filter((program) => program === "init")).toHaveLength(1);
  await place.expectSound();
});

test("the access that the team has just given holds in the next request", async (t) => {
  const place = await engineeringFor(t);
  const { publish, register, module, state, provider, clock } = place;
  const { a1 } = await publish("acme/shop", 777);
  const [shop] = state.repositories.splice(0);
  await register(w1);
  module().start();
  const tokens = () =>
    provider.calls.filter(({ request }) => request.endsWith("/access_tokens")).length;

  const cause = { code: "no-access", text: "a Factory não tem acesso ao repositório" };
  expect(await module().bringTarget(w1)).toEqual({ kind: "blocked", cause });
  expect(tokens()).toBe(1);

  state.repositories.push({ ...shop!, branches: {} });
  await clock.advance(2 * 60_000);
  const missing = { code: "target-missing", text: "a branch `main` não existe" };
  expect(await module().bringTarget(w1)).toEqual({ kind: "blocked", cause: missing });
  expect(tokens()).toBe(2);

  state.repositories = [shop!];
  provider.trouble({ kind: "dropped" }, { bucket: "graphql", times: 1 });
  expect(await module().bringTarget(w1)).toEqual({ kind: "inconclusive" });
  await clock.advance(2 * 60_000);
  expect(await module().bringTarget(w1)).toEqual({ kind: "kept", commit: a1 });
  expect(tokens()).toBe(2);
  await place.expectSound();
});

test("a change in the Installation wakes a copy that was held", async (t) => {
  const place = await engineeringFor(t);
  const { publish, register, module, operatingCondition } = place;
  const { a1 } = await publish("acme/shop", 777);
  await register(w1);
  const check = vi.spyOn(operatingCondition, "check");
  operatingCondition.isStopping = true;
  module().start();
  const answer = module().bringTarget(w1);
  await vi.waitFor(() => expect(check).toHaveBeenCalledOnce(), patience);

  operatingCondition.isStopping = false;
  expect(await module().installationChanges.changed()).toEqual({ kind: "noted" });

  expect(await answer).toEqual({ kind: "kept", commit: a1 });
  await place.expectSound();
});

test("a stop cuts the copy without waiting for it, and the next start does it again", async (t) => {
  const place = await engineeringFor(t);
  const { publish, register, module, restart, run, logged, database, folderOf } = place;
  const { a1 } = await publish("acme/shop", 777);
  await register(w1);
  module().start();
  let stopped: Promise<void> | undefined;
  run.mockImplementation(async (command) => {
    if (programOf(command) === "fetch") stopped ??= module().stop();
    return await runGit(command);
  });

  expect(await module().bringTarget(w1)).toEqual({ kind: "inconclusive" });
  await stopped;
  const pendingCopies = () => database.read.all("SELECT pending FROM repositories");
  expect(JSON.parse(String(pendingCopies()[0]!["pending"]))).toMatchObject({ failures: 0 });
  expect(logged).toEqual([]);

  (await restart()).start();
  await vi.waitFor(() => expect(pendingCopies()).toEqual([{ pending: null }]), patience);
  expect(await refsOf(folderOf(777))).toEqual([`${main} ${a1}`]);
  await place.expectSound();
});
