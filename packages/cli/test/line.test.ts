import { describe, expect, test } from "vitest";
import { installation } from "./cli.ts";

const general = `\
factory setup    Cria o que falta na pasta da Instalação
factory run      Inicia o Controlador
factory stop     Manda o Controlador parar, guardando o progresso
factory status   Mostra o que espera uma pessoa, o que anda e o que está na fila
factory config   Mostra a Configuração vigente; as revisões dela; confere o \`config.yaml\`, sem aplicar; aplica o \`config.yaml\`
factory quota    Mostra a cota do GitHub e as janelas fechadas
factory records  Encerra os registros, antes de trocar de Release; reabre os registros

Para ver as linhas de um: \`factory help config\`.
`;
const ofConfig = `\
factory config            Mostra a Configuração vigente
factory config --history  As revisões dela
factory config check      Confere o \`config.yaml\`, sem aplicar
factory config apply      Aplica o \`config.yaml\`
`;
const ofRecords = `\
factory records close   Encerra os registros, antes de trocar de Release
factory records reopen  Reabre os registros
`;
const ofSetup = "factory setup  Cria o que falta na pasta da Instalação\n";
const ofQuota = "factory quota  Mostra a cota do GitHub e as janelas fechadas\n";
const ofStop = "factory stop  Manda o Controlador parar, guardando o progresso\n";

test.for([
  { line: "factory", out: general },
  { line: "factory help", out: general },
  { line: "factory --help", out: general },
  { line: "factory help config", out: ofConfig },
  { line: "factory config --help", out: ofConfig },
  { line: "factory records close --help", out: ofRecords },
  { line: "factory help records close", out: ofRecords },
  { line: "factory config --history --help", out: ofConfig },
  { line: "factory stop --help", out: ofStop },
  { line: "factory --version", out: "0.1.0\n" },
])("`$line` only writes, and ends with 0", async ({ line, out }) => {
  const { asked, run } = installation();
  expect(await run(line)).toEqual({ kind: "done", code: 0, out, err: "" });
  expect(asked).toEqual([]);
});

test("`factory run` is of the assembly, and the CLI says nothing", async () => {
  const { asked, run } = installation();
  expect(await run("factory run")).toEqual({ kind: "run", out: "", err: "" });
  expect(asked).toEqual([]);
});

const id = "1-6a3f0c52-0d3b-4d0e-9f57-3c1f2f0a7b11";
const notAnIdentity = (value: string) =>
  `\`${value}\` não é a identidade de um comando. Use uma como \`${id}\`.`;

describe("a line that is not valid ends with 2, with the help, and opens nothing", () => {
  test.for([
    { line: "factory nope", problem: "Não existe `factory nope`.", help: general },
    { line: "factory help nope", problem: "Não existe `factory nope`.", help: general },
    { line: "factory --force", problem: "`--force` não vale aqui.", help: general },
    { line: "factory --id x", problem: "`--id` não vale aqui.", help: general },
    { line: "factory --version --version", problem: "`--version` aparece mais de uma vez." },
    { line: "factory stop now", problem: "Não entendi `now`.", help: ofStop },
    { line: "factory stop -- --now", problem: "Não entendi `--now`.", help: ofStop },
    { line: "factory config chek", problem: "Não entendi `chek`.", help: ofConfig },
    { line: "factory config check now", problem: "Não entendi `now`.", help: ofConfig },
    { line: "factory --force stop", problem: "`--force` não vale aqui.", help: ofStop },
    { line: "factory stop -f", problem: "`-f` não vale aqui.", help: ofStop },
    { line: "factory stop --version", problem: "`--version` não vale aqui.", help: ofStop },
    { line: `factory setup --id ${id}`, problem: "`--id` não vale aqui.", help: ofSetup },
    { line: `factory config check --id ${id}`, problem: "`--id` não vale aqui.", help: ofConfig },
    {
      line: "factory config check --history",
      problem: "`--history` não vale aqui.",
      help: ofConfig,
    },
    { line: "factory quota --history", problem: "`--history` não vale aqui.", help: ofQuota },
    {
      line: "factory config --history --history",
      problem: "`--history` aparece mais de uma vez.",
      help: ofConfig,
    },
    {
      line: `factory stop --id ${id} --id ${id}`,
      problem: "`--id` aparece mais de uma vez.",
      help: ofStop,
    },
    { line: "factory stop --id", problem: "`--id` precisa de um valor.", help: ofStop },
    { line: "factory stop --id=", problem: "`--id` precisa de um valor.", help: ofStop },
    { line: "factory stop --id --help", problem: "`--id` precisa de um valor.", help: ofStop },
    { line: "factory stop --id 9f3a", problem: notAnIdentity("9f3a"), help: ofStop },
    { line: `factory stop --id ${id}0`, problem: notAnIdentity(`${id}0`), help: ofStop },
    { line: `factory stop --id x${id}`, problem: notAnIdentity(`x${id}`), help: ofStop },
  ])("`$line`", async ({ line, problem, help = general }) => {
    const { asked, run } = installation();
    const err = `${problem}\n\n${help}`;
    expect(await run(line)).toEqual({ kind: "done", code: 2, out: "", err });
    expect(asked).toEqual([]);
  });

  test.for([
    { line: "factory records", help: ofRecords },
    // Half of a line that the CLI wrote: another problem would hide what is missing.
    { line: `factory records --id ${id}`, help: ofRecords },
    { line: `factory config --id ${id}`, help: ofConfig },
  ])("`$line`, which lacks the act", async ({ line, help }) => {
    const { asked, run } = installation();
    expect(await run(line)).toEqual({ kind: "done", code: 2, out: "", err: help });
    expect(asked).toEqual([]);
  });
});
