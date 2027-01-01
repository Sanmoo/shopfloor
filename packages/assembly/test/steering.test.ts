import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import type * as resources from "@factory/resources/module";
import type * as github from "@factory/shared/github";
import { openDatabase } from "@factory/shared/sqlite";
import { beforeAll, expect, test, type TestContext, vi } from "vitest";
import { files, repositoryIn } from "./definition-repository.ts";
import { gitHubWorld } from "./github-world.ts";
import { installedFor, keepCompiled, programs } from "./installed.ts";

beforeAll(keepCompiled);

const given = vi.hoisted(
  () => ({}) as { provider: Awaited<ReturnType<typeof gitHubWorld>>["provider"]; programs: string },
);
vi.mock("@factory/shared/github", async (importOriginal) => {
  const real = await importOriginal<typeof github>();
  const createGitHub: typeof real.createGitHub = (deps) => {
    const { provider } = given;
    const created = real.createGitHub({ ...deps, send: provider.send });
    return { of: (module) => provider.withGit(created.of(module)) };
  };
  return { ...real, createGitHub };
});
// In a worktree, nobody compiled the program that goes in an image.
vi.mock("@factory/resources/module", async (importOriginal) => {
  const real = await importOriginal<typeof resources>();
  const createResources = (deps: resources.Deps) =>
    real.createResources({ ...deps, sandboxPrograms: given.programs });
  return { ...real, createResources };
});

/** An Installation with a Definition, and the GitHub of its target. */
async function working(t: TestContext) {
  const installation = await installedFor(t);
  const { root, clock, line } = installation;
  const said = async (typed: string) => {
    const { code, out } = (await line(typed)) as { code: number; out: string };
    return { code, out: out.replaceAll(/ {2,}/g, " ") };
  };
  const until = async (isSo: () => Promise<boolean>) => {
    while (!(await isSo()) && !t.signal.aborted) await clock.advance(5000);
  };
  given.programs = join(root, "programs");
  await mkdir(join(given.programs, "linux-amd64"), { recursive: true });
  await writeFile(join(given.programs, "linux-amd64/factory-sandbox"), "the program");

  const first = await repositoryIn(root);
  const world = await gitHubWorld(t, clock, first);
  given.provider = world.provider;
  expect(await said("factory config apply")).toMatchObject({ code: 0 });
  expect(await said(`factory definition apply ${first.commit}`)).toMatchObject({ code: 0 });
  /** The Work has its code, and waits for the image of its Sandbox: nobody builds one here. */
  const preparing = () =>
    until(async () => (await said("factory image")).out.includes(" em preparação"));
  return { ...installation, said, until, first, world, preparing };
}

test("a label becomes a Work that asks for its image, nobody takes what it uses from under it, and the stop frees its slot", async (t) => {
  const { root, clock, live, said, until, first, world, preparing } = await working(t);
  // The next one does not have the agent.
  const { "agents/builder.yaml": builder, ...others } = files;
  const processes = files["processes/standard.yaml"].replace("builder", "maker");
  await rm(join(root, "definition/agents/builder.yaml"));
  const { commit } = await repositoryIn(root, {
    ...others,
    "agents/maker.yaml": builder,
    "processes/standard.yaml": processes,
  });

  const code = await live({}, async (...[, , , , , steering]) => {
    const { candidateValidation, liveBindings, installationChanges } = steering;
    // The first reading of GitHub, which finds nothing.
    const hasRead = () => world.provider.calls.some(({ module }) => module === "steering");
    await vi.waitUntil(hasRead, { interval: 1, timeout: 5000 });
    const validate = candidateValidation.validate.bind(candidateValidation);
    const issue = Promise.withResolvers<ReturnType<typeof world.open>>();
    // The ticket enters after Steering said that nobody uses the agent.
    vi.spyOn(candidateValidation, "validate").mockImplementationOnce(async (asked) => {
      const answer = await validate(asked);
      issue.resolve(world.open(41));
      await clock.advance(60_000);
      // The check has 110 s of that clock, and to enter is real I/O: from here on, it does not move.
      await vi.waitFor(
        async () => expect((await liveBindings.current()).bindings).toHaveLength(1),
        { interval: 1, timeout: 5000 },
      );
      return answer;
    });
    expect(await said(`factory definition apply ${commit}`)).toEqual({
      code: 2,
      out: `Nada foi aplicado, porque algo mudou durante a conferência: um Trabalho começou. Confira de novo: \`factory definition check ${commit}\`.\n`,
    });
    expect((await said("factory definition")).out).toContain(first.version);
    const affected = {
      code: 2,
      out: expect.stringContaining("Afeta: acme/shop#41 (w1).") as string,
    };
    expect(await said(`factory definition check ${commit}`)).toMatchObject(affected);
    // The credential of its agent would be the key of the App.
    const config = join(root, "config.yaml");
    const text = await readFile(config, "utf8");
    await writeFile(config, text.replace("github-app.pem", "claude-login"));
    expect(await said("factory config check")).toMatchObject(affected);

    const told = vi.spyOn(installationChanges, "changed");
    await writeFile(config, `${text}pollingSeconds: 90\n`);
    expect(await said("factory config apply")).toMatchObject({ code: 0 });
    await until(async () => told.mock.calls.length > 0);

    await preparing();
    expect((await said("factory status")).out).toContain("\nVagas 1 de 1\n");
    const [claim] = (await issue.promise).comments;
    expect(claim!.body).toContain("\nA Factory assumiu este Ticket.\n");
  });
  expect(code).toBe(0);
  expect((await said("factory status")).out).toContain("\nVagas 0 de 1\n");
  // Not the comment: the Factory found it in the ticket, and knows that it is its own.
  const closing = await said("factory records close");
  expect(closing.code).toBe(3);
  expect(closing.out.match(/^Condução .*(?=`.*`\.)/gm)).toEqual([
    "Condução falta Trabalho w1 de acme/shop#41: Não terminou. Cancele: ",
  ]);
  // Without a Controller, the answer does not wait for who would do it.
  expect(await said("factory ticket acme/shop#41 cancel")).toEqual({
    code: 0,
    out: expect.stringContaining("ainda espera o Controlador ser iniciado") as string,
  });
  expect((await said("factory ticket acme/shop#41")).out).toContain(" cancel em andamento");
  expect((await said("factory work acme/shop#41")).out).toContain("\nEstado cancelando\n");
  const history = (await said("factory work acme/shop#41 --history")).out;
  expect(history).toMatch(/\nEXECUÇÃO 1\n.+\nATIVIDADES · EXECUÇÃO 1\n.+\nbuild devida /s);
  expect(world.provider.problems).toEqual([]);
});

/** A Work whose agent left one commit, and then no Controller. `attended`: before it stops. */
async function keeping(
  t: TestContext,
  attended: (said: (typed: string) => Promise<object>) => Promise<unknown> = async () => {},
) {
  const installation = await working(t);
  const { root, live, said, first, world, preparing } = installation;
  const { git } = first;
  const folder = join(root, "exported");
  await mkdir(folder);
  let unit = "";
  let kept = "";
  const code = await live({}, async (...[, , , , , { ticketSituation }]) => {
    world.open(41);
    await preparing();
    const ticket = await ticketSituation.read({ ticket: "acme/shop#41" });
    unit = (ticket as { openUnit: string }).openUnit;
    // No agent runs here.
    const copies = join(root, "records/engineering/repositories");
    const copy = join(copies, (await readdir(copies))[0]!);
    const tree = `${first.commit}^{tree}`;
    kept = await git("-C", copy, "commit-tree", "-p", first.commit, "-m", "one more", tree);
    await git("-C", copy, "update-ref", `refs/units/${unit}/${kept}`, kept);
    const records = openDatabase(join(root, "records/engineering/records.db"), [""]);
    records.transaction((db) =>
      db.run(
        "UPDATE changes SET document = json_set(document, '$.startCommit', ?, '$.loose', json_array(?))",
        first.commit,
        kept,
      ),
    );
    records.close();
    await attended(said);
  });
  expect(code).toBe(0);
  return { ...installation, git, folder, unit, kept };
}

test("the commits of a Work go to a folder of the person, also without its ticket", async (t) => {
  // The folder is of who runs the line, and who writes is the Controller.
  const line = "factory work acme/shop#41 export exported";
  let exported = {};
  const { root, said, git, folder, unit, kept } = await keeping(t, async (ask) => {
    exported = await ask(line);
  });
  const file = join(folder, `${unit}.bundle`);
  expect(exported).toMatchObject({
    code: 0,
    out: expect.stringContaining(`Commits gravados em ${file}.\n`) as string,
  });
  // With only the commit of the target, `git` opens it.
  const clone = join(root, "clone");
  await git("init", "--quiet", "--bare", clone);
  await git("-C", clone, "fetch", "--quiet", "--depth=1", join(root, "definition"), "main");
  await git("-C", clone, "fetch", "--quiet", file, "refs/*:refs/units/*");
  expect(await git("-C", clone, "log", "--format=%H", "--all")).toContain(kept);
  const written = await readFile(file);
  expect(await said(line)).toMatchObject({ code: 2 });
  expect((await readFile(file)).equals(written)).toBe(true);

  // Only what Steering knows is gone.
  await rm(join(root, "records/steering/records.db"));
  const unavailable = { code: 3, out: "Condução: indisponível agora. Use o UUID.\n" };
  expect(await said("factory work acme/shop#41")).toEqual(unavailable);
  const work = await said(`factory work ${unit}`);
  expect(work.code).toBe(3);
  expect(work.out).toContain("\nCódigo guardado nesta Instalação");
  await rm(file);
  expect(await said(`factory work ${unit} export exported`)).toMatchObject({ code: 0 });
});

/** The real `git`, but for the one that writes the commits, which says who it is and never ends. */
const slowGit = (asked: string) => `#!/bin/sh
case "$*" in *"bundle create"*) echo $$ > '${asked}'; exec sleep 60;; esac
PATH='${programs}' exec git "$@"
`;

test("a signal in the middle of an export leaves nothing in the folder of the person", async (t) => {
  const { root, run, said, folder, unit } = await keeping(t);
  const asked = join(root, "asked");
  await writeFile(join(given.programs, "git"), slowGit(asked), { mode: 0o700 });
  const path = [given.programs, programs].join(delimiter);
  const typed = `factory work ${unit} export ${folder}`;
  /** `interrupt`: once `git` writes in the folder. */
  const cut = async <Ended>(ended: Promise<Ended>, interrupt: () => void) => {
    await vi.waitFor(() => readFile(asked), { interval: 5, timeout: 9000 });
    expect(await readdir(folder)).toHaveLength(1);
    interrupt();
    const answer = await ended;
    expect(await readdir(folder)).toEqual([]);
    const writer = Number(await readFile(asked, "utf8"));
    expect(() => process.kill(writer, 0)).toThrow("ESRCH");
    await rm(asked);
    return answer;
  };
  const exporting = run(typed, { path });
  const killed = await cut(exporting.ended(), () => exporting.send("SIGINT"));
  expect(killed).toMatchObject({ signal: "SIGINT", out: "", err: "" });

  // Each signal does the same, and a whole process for each one would take a second.
  vi.stubEnv("PATH", path);
  t.onTestFinished(() => void vi.unstubAllEnvs());
  const kill = process.kill.bind(process);
  const received: unknown[] = [];
  vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
    if (pid !== process.pid) return kill(pid, signal);
    received.push(signal);
    return true;
  });
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) {
    await cut(said(typed), () => {
      process.emit(signal, signal);
      // Who closes a terminal sends two: the second one does not end the process before it cleans up.
      expect(process.emit(signal, signal)).toBe(true);
    });
  }
  expect(received).toEqual(signals);
  vi.unstubAllEnvs();
  expect(await said(typed)).toMatchObject({ code: 0 });
});
