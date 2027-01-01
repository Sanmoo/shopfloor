import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { expect, test, vi } from "vitest";
import { files, repositoryIn } from "./definition-repository.ts";
import { installationFor } from "./installation.ts";

test("the check reads each target on GitHub, and refuses only the one without its branch", async (t) => {
  const { root, line } = await installationFor(t);
  const targets = `targets:
  site: { repository: acme/site, base: develop, implementation: standard, environment: { from: definition, name: node } }
`;
  const factory = files["factory.yaml"].replace("targets:\n", targets);
  const { version } = await repositoryIn(root, { ...files, "factory.yaml": factory });
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  expect(await line("factory definition check")).toMatchObject({
    code: 2,
    out: `\
A Definição ${version} não pode ser aplicada. Nada mudou.

Onde               Problema                                       Como corrigir
factory.yaml:5:40  A branch \`develop\` não existe em \`acme/site\`.  Crie a branch, ou corrija \`base\` no alvo \`site\`.

É a primeira Definição desta Instalação.
`,
  });
});

test("a target that is not read before the deadline is not an error, and the line gets the answer", async (t) => {
  const { root, clock, line, live } = await installationFor(t);
  const factory = files["factory.yaml"].replace("from: definition, name: node", "from: target");
  await repositoryIn(root, { ...files, "factory.yaml": factory });
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  // The real `git`, but for what goes to GitHub, which never ends.
  const folder = join(root, "programs");
  const path = process.env["PATH"]!;
  const asked = join(folder, "asked");
  await mkdir(folder);
  await writeFile(
    join(folder, "git"),
    `#!/bin/sh\ncase "$*" in *https://*) : > '${asked}'; exec sleep 60;; esac\nPATH='${path}' exec git "$@"\n`,
    { mode: 0o700 },
  );
  vi.stubEnv("PATH", [folder, path].join(delimiter));
  t.onTestFinished(() => void vi.unstubAllEnvs());

  const code = await live({}, async () => {
    const answer = line("factory definition check");
    await vi.waitUntil(() => existsSync(asked), { interval: 5, timeout: 9000 });
    // The line waits for 130 s.
    await clock.advance(110_000);
    expect(await answer).toMatchObject({
      code: 3,
      out: expect.stringContaining(
        "Não foi possível ler `acme/shop`: o GitHub não respondeu a tempo.",
      ) as string,
    });
  });
  expect(code).toBe(0);
});

test("the records are not closed while a unit has not ended", async (t) => {
  const { root, line, live } = await installationFor(t);
  const { commit, version } = await repositoryIn(root);
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  expect(await line(`factory definition apply ${commit}`)).toMatchObject({ code: 0 });
  await live({}, async (_administration, _definition, _resources, _execution, { workUnits }) => {
    const unit = "9f3a1c2e-5b7d-4c1e-8a90-1d2e3f4a5b6c";
    const ofTicket = { ticketSlug: "42", footer: "Refs #42" };
    const registered = { kind: "registered", branch: "factory/42-9f3a1c2e" };
    expect(
      await workUnits.register({ unit, definition: version, target: "shop", ...ofTicket }),
    ).toEqual(registered);
  });

  const { code, out } = (await line("factory records close")) as { code: number; out: string };
  const item =
    "Engenharia falta Trabalho factory/42-9f3a1c2e: O Trabalho não terminou. Inicie o Controlador e espere o fim dele, ou cancele-o.";
  expect({ code, out: out.replaceAll(/ {2,}/g, " ") }).toEqual({
    code: 3,
    out: `Ainda não dá para encerrar. Falta:\n\nContexto Situação O quê O que fazer\n${item}\n`,
  });
});
