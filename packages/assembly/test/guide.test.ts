import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { installationFor } from "./installation.ts";

const guide = join(import.meta.dirname, "../../../docs/guides/installation.md");

test("the `config.yaml` of the installation guide is accepted as it is written there", async (t) => {
  const { root, line } = await installationFor(t);
  const blocks = (await readFile(guide, "utf8")).matchAll(/^```yaml\n(.*?)^```$/gms);
  const [example, ...others] = [...blocks].map(([, content]) => content!);
  expect(others).toEqual([]);
  await writeFile(join(root, "config.yaml"), example!);
  expect(await line("factory config check")).toMatchObject({
    code: 0,
    out: expect.stringContaining("O `config.yaml` pode ser aplicado.") as string,
  });
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  expect(await line("factory status")).toMatchObject({
    code: 0,
    out: expect.stringMatching(/\nVagas +0 de 1\n/) as string,
  });
});
