import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { expect, test } from "vitest";
import { repositoryIn } from "./definition-repository.ts";
import { installationFor } from "./installation.ts";

const folder = join(import.meta.dirname, "../../../model-definition");

test("the Definition that goes in the Release is valid, without any error or warning", async (t) => {
  const { root, line } = await installationFor(t);
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const paths = entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
  const read = async (path: string) =>
    [relative(folder, path), await readFile(path, "utf8")] as const;
  const { commit } = await repositoryIn(
    root,
    Object.fromEntries(await Promise.all(paths.map(read))),
  );
  expect(await line("factory config apply")).toMatchObject({ code: 0 });

  // With the warnings, if there were any.
  expect(await line("factory definition check")).toMatchObject({
    code: 0,
    out: `O commit ${commit} pode ser aplicado.\n\nÉ a primeira Definição desta Instalação.\n\nPara aplicar: \`factory definition apply ${commit}\`.\n`,
  });
});
