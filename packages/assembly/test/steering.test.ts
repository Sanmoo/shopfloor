import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type * as resources from "@factory/resources/module";
import type * as github from "@factory/shared/github";
import { expect, test, vi } from "vitest";
import { files, repositoryIn } from "./definition-repository.ts";
import { gitHubWorld } from "./github-world.ts";
import { installationFor } from "./installation.ts";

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

test("a label becomes a Work that asks for its image, nobody takes what it uses from under it, and the stop frees its slot", async (t) => {
  const { root, clock, line, live } = await installationFor(t);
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

    await until(async () => (await said("factory image")).out.includes(" em preparação"));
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
  expect(world.provider.problems).toEqual([]);
});
