import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import type { DefinitionVersion } from "@factory/definition/api/types";
import { expect, test, type TestContext } from "vitest";
import { commitOnly, type InGit } from "../git.ts";
import { engineeringFor, programOf, w1, w2 } from "./engineering.ts";

const ask = (request: number) => ({ unit: w1, run: "r1", position: "0", attempt: 1, request });
const declaration = { "setup/tools.sh": { executable: "apt-get install -y git\n" } };

/** W1 is registered, `main` is in `a1`, and the work loop runs. */
async function begin(t: TestContext) {
  const place = await engineeringFor(t);
  const { path } = await place.publish("acme/shop", 777);
  await place.register(w1);
  place.module().start();
  const declare = async (request: number) => {
    const { changeAroundActivity } = place.module();
    const answer = await changeAroundActivity.effectiveDeclaration(ask(request));
    if (answer.kind !== "identified") return answer;
    return Object.fromEntries(
      answer.files.map(({ path: name, content, executable }) => {
        const text = Buffer.from(content).toString();
        return [name, executable ? { executable: text } : text];
      }),
    );
  };
  return {
    ...place,
    /** The files of the Declaration, or why there are none. */
    declare,
    /** `main` goes to a commit with only these files. */
    moveTo: (files: Record<string, InGit>) => commitOnly(path, "refs/heads/main", files),
    folder: () => mkdtemp(join(place.directory, "..", "copy-")),
    copy: (commit: string, into: string, unit = w1) =>
      place.module().changeAroundActivity.copyCode({ unit, repository: "acme/shop", commit, into }),
  };
}

test("the environment and the code are of the commit that the request read, whatever comes later", async (t) => {
  const place = await begin(t);
  const { declare, moveTo, copy, folder, definitionContent, restart, run, database } = place;
  const a2 = await moveTo({
    "code.txt": "a2",
    ".factory/Dockerfile": "FROM debian:14\n",
    ".factory/setup/tools.sh": declaration["setup/tools.sh"],
  });
  const second = { Dockerfile: "FROM debian:14\n", ...declaration };
  expect(await declare(1)).toEqual(second);

  // Another Definition takes the environment of the target from itself.
  const { shop } = sampleDefinition().targets;
  const version: DefinitionVersion = `acme/factory-definition@${"2".repeat(40)}`;
  const environment = { from: "definition", name: "api" } as const;
  definitionContent.keep(
    sampleDefinition({ version, targets: { shop: { ...shop!, base: "next", environment } } }),
  );
  definitionContent.apply(version);
  const a3 = await moveTo({ "code.txt": "a3", ".factory/Dockerfile": "FROM debian:15\n" });

  (await restart()).start();
  run.mockClear();
  expect(await declare(1)).toEqual(second);
  expect(run.mock.calls.map(([command]) => programOf(command))).not.toContain("fetch");
  expect(await declare(2)).toEqual({ Dockerfile: "FROM debian:15\n" });

  const kept = database.read.all("SELECT * FROM answers ORDER BY request");
  const answer = { unit: w1, attempt: '["r1","0",1]', act: "effectiveDeclaration" };
  expect(kept).toEqual([
    { ...answer, request: "1", answer: JSON.stringify({ commit: a2 }) },
    { ...answer, request: "2", answer: JSON.stringify({ commit: a3 }) },
  ]);
  const into = await folder();
  expect(await copy(a2, into)).toEqual({ kind: "copied" });
  expect(await readFile(join(into, "code.txt"), "utf8")).toBe("a2");
  await place.expectSound();
});

test("the environment that is in the Definition comes from the bound version, and the target is read too", async (t) => {
  const place = await engineeringFor(t);
  const { publish, definitionContent, module, directory } = place;
  const { a1 } = await publish("acme/api", 777);
  const definition = sampleDefinition();
  definitionContent.keep(definition, {
    "environments/api/Dockerfile": { content: "FROM debian:13\n" },
    "environments/api/setup/tools.sh": { content: "ls\n", isExecutable: true },
  });
  const { workUnits, changeAroundActivity } = module();
  const what = { definition: definition.version, target: "api", ticketSlug: "42", footer: "" };
  await workUnits.register({ unit: w1, ...what });
  module().start();

  const answer = await changeAroundActivity.effectiveDeclaration(ask(1));

  expect(answer).toEqual({
    kind: "identified",
    files: [
      { path: "Dockerfile", content: Buffer.from("FROM debian:13\n"), executable: false },
      { path: "setup/tools.sh", content: Buffer.from("ls\n"), executable: true },
    ],
  });
  expect(await place.bring(w1)).toEqual({ commit: a1 });
  definitionContent.damage(definition.version);
  expect(await changeAroundActivity.effectiveDeclaration(ask(1))).toEqual({
    kind: "blocked",
    fact: {
      code: "definition-unreadable",
      text: "a cópia guardada da Definição deste Trabalho está estragada",
    },
  });
  expect(await readdir(join(directory, "incoming"))).toEqual([]);
  await place.expectSound();
});

test("a link and a submodule in the Declaration are refused, and the team knows which ones", async (t) => {
  const { declare, moveTo, expectSound } = await begin(t);
  await moveTo({
    ".factory/Dockerfile": { link: "/etc/passwd" },
    ".factory/libs": { submodule: "1".repeat(40) },
  });

  const names = "not-a-file: Dockerfile not-a-file: libs";
  const text = `a Declaração de ambiente é inválida: ${names}`;
  expect(await declare(1)).toEqual({
    kind: "blocked",
    fact: { code: "declaration-invalid", text },
  });

  await moveTo({ "code.txt": "a3" });
  expect(await declare(1)).toEqual({
    kind: "blocked",
    fact: {
      code: "declaration-missing",
      text: "a Declaração de ambiente não existe em `.factory/`",
    },
  });
  await expectSound();
});

test("a damaged repository does not leave a new request waiting for GitHub", async (t) => {
  const { bring, declare, folderOf, provider } = await begin(t);
  await bring(w1);
  provider.trouble({ kind: "dropped" }, { bucket: "git", times: 1 });
  expect(await declare(2)).toEqual({ kind: "inconclusive" });

  await rm(join(folderOf(777), "HEAD"));
  expect(await declare(2)).toEqual({
    kind: "blocked",
    fact: { code: "version-damaged", text: "a versão guardada não está íntegra" },
  });
});

test("the repository that is gone comes back for who copies the code, also when another unit asked first", async (t) => {
  const place = await begin(t);
  const { bring, register, copy, folder, folderOf, moveTo, database, provider } = place;
  await register(w2, "43");
  const { commit } = (await bring(w1)) as { commit: string };
  database.transaction((db) =>
    db.run(
      "UPDATE changes SET document = json_set(document, '$.startCommit', ?) WHERE id = ?",
      commit,
      w1,
    ),
  );
  await moveTo({ "code.txt": "a2", ".factory/Dockerfile": "FROM x\n" });

  await rm(folderOf(777), { recursive: true });
  provider.trouble({ kind: "dropped" }, { bucket: "graphql", times: 1 });
  expect(await copy(commit, await folder())).toEqual({ kind: "inconclusive" });
  expect(place.logged.splice(0)).toMatchObject([{ code: "github-not-read", reason: "network" }]);
  expect(await copy(commit, await folder())).toEqual({ kind: "copied" });

  await rm(folderOf(777), { recursive: true });
  await bring(w2);
  const into = await folder();
  expect(await copy(commit, into)).toEqual({ kind: "copied" });
  expect(await readFile(join(into, "code.txt"), "utf8")).toBe("a1");
  await place.expectSound();
});

test("only a commit of the unit is copied", async (t) => {
  const place = await begin(t);
  const { bring, register, copy, folder, moveTo, module } = place;
  await register(w2, "43");
  const brought = await bring(w1);
  const { commit } = brought as { commit: string };
  const a2 = await moveTo({ "run.sh": { executable: "ls" }, ".factory/Dockerfile": "FROM x\n" });
  await expect(copy(commit, await folder(), w2)).rejects.toThrow("has no code");
  await bring(w2);

  await expect(copy(a2, await folder())).rejects.toThrow(`does not have the commit ${a2}`);
  const into = await folder();
  expect(await copy(a2, into, w2)).toEqual({ kind: "copied" });
  expect((await stat(join(into, "run.sh"))).mode & 0o100).toBe(0o100);

  place.run.mockResolvedValueOnce({ kind: "timed-out" });
  expect(await copy(commit, await folder())).toEqual({ kind: "inconclusive" });
  place.logged.length = 0;
  await place.expectSound();
  await module().stop();
  expect(await copy(commit, await folder())).toEqual({ kind: "inconclusive" });
});
