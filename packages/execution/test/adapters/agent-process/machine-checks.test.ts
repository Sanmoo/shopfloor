import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { checkIsolation } from "../../../src/adapters/agent-process/machine-checks.ts";
import { machineChecks } from "../../../src/module.ts";

test("a machine with `bwrap` and namespaces serves", async () => {
  expect(await machineChecks()).toEqual([]);
});

test("without `bwrap`, says what to install", async () => {
  expect(await checkIsolation("/missing/bwrap")).toEqual([
    "O programa `bwrap` não foi encontrado. Instale o pacote `bubblewrap`.",
  ]);
});

test.each([
  {
    script: "echo 'bwrap: setting up uid map: Permission denied' >&2; exit 1",
    error: "bwrap: setting up uid map: Permission denied",
  },
  { script: "kill -KILL $$", error: "killed" },
])("when `bwrap` fails, says what to allow: $error", async ({ script, error }) => {
  const folder = await mkdtemp(join(tmpdir(), "bwrap-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const bwrap = join(folder, "bwrap");
  await writeFile(bwrap, `#!/bin/sh\n${script}\n`);
  await chmod(bwrap, 0o700);
  expect(await checkIsolation(bwrap)).toEqual([
    `O \`bwrap\` não consegue isolar processos nesta máquina: ${error}. Libere os namespaces de usuário. No Ubuntu, eles são bloqueados por \`kernel.apparmor_restrict_unprivileged_userns\`.`,
  ]);
});
