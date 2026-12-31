import { mkdtemp, rm, writeFile } from "node:fs/promises";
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

async function programThat(script: string, mode = 0o700): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "bwrap-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const bwrap = join(folder, "bwrap");
  await writeFile(bwrap, `#!/bin/sh\n${script}\n`, { mode });
  return bwrap;
}

const advice =
  " Libere os namespaces de usuário. No Ubuntu, eles são bloqueados por `kernel.apparmor_restrict_unprivileged_userns`.";

test.each([
  { error: "bwrap: setting up uid map: Permission denied", says: advice },
  { error: "bwrap: Can't find source path /usr: Permission denied", says: "" },
])(
  "when `bwrap` fails, only of a namespace says what to allow: $error",
  async ({ error, says }) => {
    const bwrap = await programThat(`echo "${error}" >&2; exit 1`);
    expect(await checkIsolation(bwrap)).toEqual([
      `O \`bwrap\` não consegue isolar processos nesta máquina: ${error}.${says}`,
    ]);
  },
);

test("a `bwrap` that does not begin, or that is killed, is not a matter of namespaces", async () => {
  const forbidden = await programThat("exit 0", 0o600);
  const problem = "O `bwrap` não consegue isolar processos nesta máquina";
  expect(await checkIsolation(forbidden)).toEqual([`${problem}: ${forbidden}: EACCES.`]);
  expect(await checkIsolation(await programThat("kill -KILL $$"))).toEqual([`${problem}: killed.`]);
});

test("a `bwrap` that does not answer proves nothing about the machine", async () => {
  const bwrap = await programThat("exec sleep 60");
  await expect(checkIsolation(bwrap, 0.05)).rejects.toThrow("did not answer");
});
