import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { expect, test } from "vitest";
import { repositoryIn } from "./definition-repository.ts";
import { installationFor } from "./installation.ts";

const folder = join(import.meta.dirname, "../../../model-definition");

test("the only error of the Definition that goes in the Release is its example target, and there is no warning", async (t) => {
  const { root, line } = await installationFor(t);
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const paths = entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
  const read = async (path: string) =>
    [relative(folder, path), await readFile(path, "utf8")] as const;
  const { version } = await repositoryIn(
    root,
    Object.fromEntries(await Promise.all(paths.map(read))),
  );
  expect(await line("factory config apply")).toMatchObject({ code: 0 });

  // With the warnings, if there were any.
  expect(await line("factory definition check")).toMatchObject({
    code: 2,
    out: `\
A Definição ${version} não pode ser aplicada. Nada mudou.

Onde                Problema                                      Como corrigir
factory.yaml:16:17  A Factory não acha o repositório \`acme/app\`.  Confira o nome no alvo \`app\` e instale o GitHub App nele.

É a primeira Definição desta Instalação.
`,
  });
});
