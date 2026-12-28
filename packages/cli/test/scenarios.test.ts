import type { Command, Problem } from "@factory/administration/api/types";
import { installationPreparationStandIn } from "@factory/administration/api-test/installation-preparation";
import { expect, test } from "vitest";
import { NoAnswer } from "../src/module.ts";
import { installation } from "./cli.ts";

const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const typed = "1-6a3f0c52-0d3b-4d0e-9f57-3c1f2f0a7b11";

test.for([
  { line: "factory status", needs: "read" },
  { line: "factory config check", needs: "check-configuration" },
  { line: "factory config apply", needs: "apply-configuration" },
  { line: "factory stop", needs: "act" },
  { line: "factory records close", needs: "records" },
  { line: "factory records reopen", needs: "records" },
])("`$line` opens the Installation once, for `$needs`", async ({ line, needs }) => {
  const { asked, run } = installation();
  await run(line);
  expect(asked).toEqual([{ needs, seconds: 30 }]);
});

test("an act goes with the user of the system, and with one identity of the Epoch or the one that was typed", async () => {
  const { installationControl, run } = installation();
  const commands: Command[] = [];
  const contracts = {
    epoch: { current: async () => ({ kind: "known", epoch: 7 }) as const },
    installationControl: {
      ...installationControl,
      async stop({ command }: { command: Command }) {
        commands.push(command);
        return { kind: "not-running" } as const;
      },
    },
  };
  const { err } = await run("factory stop", { contracts, author: "maria" });
  await run("factory stop", { contracts });
  expect((await run(`factory stop --id ${typed}`, { contracts })).err).toBe("");

  const [first, second, third] = commands;
  expect(first).toEqual({
    id: expect.stringMatching(new RegExp(`^7-${uuid}$`)) as string,
    author: "maria",
  });
  expect(err).toBe(`Identidade do comando: ${first!.id}\n`);
  expect(second!.id).not.toBe(first!.id);
  expect(third).toEqual({ id: typed, author: "ops" });
});

test("a lost answer: the line that the CLI wrote gives it, and the same identity serves to no other act", async () => {
  const { installationControl, run } = installation();
  const contracts = {
    installationControl: {
      ...installationControl,
      async stop(request: { command: Command }) {
        await installationControl.stop(request);
        throw new NoAnswer("dropped");
      },
    },
  };
  const lost = await run("factory stop", { contracts });
  expect(lost).toMatchObject({ code: 4, out: "" });
  expect(lost.err).toContain("A CLI não sabe se o comando valeu: a conexão caiu.");
  expect(installationControl.isStopping).toBe(true);

  // Even with everything stopped, it is the answer that the command had.
  installationControl.mode = "cli";
  const repeated = /^ {2}(factory stop --id (\S+))$/m.exec(lost.err)!;
  const id = repeated[2]!;
  expect(await run(repeated[1]!)).toEqual({
    kind: "done",
    code: 0,
    out: `A parada começou. O Controlador sai quando nada mais estiver rodando e o progresso estiver guardado. Veja o que falta: \`factory status\`.\n\nEsta é a resposta do comando ${id}, que pode ser de antes. Para dar um comando novo, repita sem \`--id\`.\n`,
    err: "",
  });

  const other = await run(`factory records --id ${id} close`);
  expect(other).toMatchObject({ code: 2, err: "" });
  expect(other.out).toMatch(`A identidade ${id} já foi usada com outro comando.`);
  expect(installationControl.closedAt).toBeNull();
});

test("a CLI of another Release says how to speak to the Controller", async () => {
  const { installationControl, run } = installation();
  const contracts = {
    epoch: { current: () => Promise.reject(new NoAnswer("other-release", "0.1.0")) },
  };
  const other = { contracts, root: "/home/ana maria/factory", release: "0.2.0" };
  expect(await run("factory stop", other)).toEqual({
    kind: "done",
    code: 2,
    out: "",
    err: "O Controlador roda a Release 0.1.0, e esta CLI é da 0.2.0. Nada foi feito. Para falar com ele:\n\n  '/home/ana maria/factory/releases/0.1.0/factory.mjs' stop\n",
  });
  expect(installationControl.isStopping).toBe(false);
});

test("a new Installation, from nothing to the first revision", async () => {
  const { configurationApplication, run } = installation();
  const files = new Map<string, null>();
  const preparation = installationPreparationStandIn(107, files);
  const noRecords = { opened: { kind: "no-records", hasConfiguration: false } } as const;
  expect(await run("factory status", noRecords)).toEqual({
    kind: "done",
    code: 0,
    out: "Esta Instalação ainda não tem registros. Rode `factory setup` primeiro.\n",
    err: "",
  });
  expect(await run("factory setup", { preparation })).toMatchObject({ code: 0 });
  expect([...files.keys()]).toContain("config.yaml");

  const problem: Problem = {
    code: "invalid-value",
    path: "timeZone",
    line: null,
    message: "`Brasilia` não é um fuso.",
    fix: "Use um nome como `America/Sao_Paulo`.",
    affected: [],
  };
  const refused = { kind: "refused", problems: [problem] } as const;
  expect(
    await run("factory config check", {
      opened: { kind: "declared", archives: false, answer: refused },
    }),
  ).toMatchObject({ code: 2, out: expect.stringContaining("\ntimeZone  `Brasilia`") as string });

  const change = { path: "timeZone", before: null, after: "America/Sao_Paulo" };
  configurationApplication.file = { kind: "acceptable", changes: [change] };
  expect(await run("factory config apply")).toMatchObject({
    code: 0,
    out: expect.stringMatching(/^Aplicado\. A Configuração vigente é a revisão 1\./) as string,
  });
});

test("a Controller that is stuck: a reading and an act say it, and no act seems to have been sent", async () => {
  const { run } = installation();
  const opened = { kind: "controller-silent", pid: 42 } as const;
  const err =
    "O Controlador está com a Instalação (processo 42), mas não respondeu em 5 s. Nada foi enviado. Ele pode estar partindo: repita. Se continuar assim, leia o registro dele.\n";
  for (const line of ["factory status", "factory stop"]) {
    expect(await run(line, { opened })).toEqual({ kind: "done", code: 3, out: "", err });
  }
});
