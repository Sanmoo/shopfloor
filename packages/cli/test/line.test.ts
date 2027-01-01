import { describe, expect, test } from "vitest";
import { installation } from "./cli.ts";

const general = `\
factory setup       Cria o que falta na pasta da Instalação
factory run         Inicia o Controlador
factory stop        Manda o Controlador parar, guardando o progresso
factory status      Mostra o que espera uma pessoa, o que anda e o que está na fila
factory problem     Mostra o que parou na Factory e como resolver
factory config      Mostra a Configuração vigente; as revisões dela; confere o \`config.yaml\`, sem aplicar; aplica o \`config.yaml\`
factory quota       Mostra a cota do GitHub e as janelas fechadas
factory records     Encerra os registros, antes de trocar de Release; reabre os registros
factory definition  Mostra a Definição aplicada; as aplicações; confere um commit, ou a ponta da branch; aplica um commit
factory ticket      Lista os Tickets; com a referência, mostra um; manda um comando a um Ticket. \`check\` tenta de novo o que parou
factory work        Lista os Trabalhos ativos; os encerrados; mostra um Trabalho; o que os agentes fizeram; grava os commits do Trabalho num arquivo do Git
factory image       Lista as Imagens
factory resource    Lê de novo, no provedor, a situação de uma Sandbox
factory session     Grava a conversa de um agente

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
const ofDefinition = `\
factory definition                          Mostra a Definição aplicada
factory definition --history [--limit <n>]  As aplicações
factory definition check [commit]           Confere um commit, ou a ponta da branch
factory definition apply <commit>           Aplica um commit
`;
const ofWork = `\
factory work                            Lista os Trabalhos ativos
factory work --ended [--limit <n>]      Os encerrados
factory work <trabalho>                 Mostra um Trabalho
factory work <trabalho> --history       O que os agentes fizeram
factory work <trabalho> export <pasta>  Grava os commits do Trabalho num arquivo do Git
`;
const ofResource =
  "factory resource <identidade> verify  Lê de novo, no provedor, a situação de uma Sandbox\n";
const ofSession = "factory session <identidade> export <arquivo>  Grava a conversa de um agente\n";
const ofTicket = `\
factory ticket [--source <fonte>]    Lista os Tickets
factory ticket <referência>          Com a referência, mostra um
factory ticket <referência> <texto>  Manda um comando a um Ticket. \`check\` tenta de novo o que parou

O \`<texto>\` é um destes:

interrupt                           Interrompe o Trabalho e guarda o que já foi feito
resume                              Continua o Trabalho que foi interrompido
cancel                              Encerra o Trabalho sem entregar. Não dá para desfazer
limit minutes <n>                   Fixa o limite de tempo do Trabalho inteiro, em minutos
limit cost <n>                      Fixa o limite de custo do Trabalho inteiro, em dólares
aN resume [minutes <n>] [cost <n>]  Continua depois do Aviso aN, como a1, e fixa o limite de que ele fala
aN limit minutes <n>                Só fixa o limite de tempo de que o Aviso fala
aN limit cost <n>                   Só fixa o limite de custo de que o Aviso fala
aN discard [código]                 Mostra o que não foi guardado; com o código, aceita a perda
wN discard [código]                 O mesmo, num Trabalho que já terminou, como w1
check                               Tenta de novo, uma vez, o que a Factory deixou de tentar sozinha neste Ticket
`;
const ofSetup = "factory setup  Cria o que falta na pasta da Instalação\n";
const ofQuota = "factory quota  Mostra a cota do GitHub e as janelas fechadas\n";
const ofStatus =
  "factory status  Mostra o que espera uma pessoa, o que anda e o que está na fila\n";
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
  { line: "factory definition apply --help", out: ofDefinition },
  { line: "factory session export --help", out: ofSession },
  { line: "factory help ticket", out: ofTicket },
  { line: "factory ticket acme/app#41 --help", out: ofTicket },
  { line: "factory help work", out: ofWork },
  { line: "factory work acme/app#41 w2 export --help", out: ofWork },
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
const unit = "7c2e1b90-0000-4000-8000-000000000002";
const notALimit = (value: string) =>
  `\`${value}\` não é um número de 1 a 1000. Use um como \`50\`.`;
const notATicket = (value: string) =>
  `\`${value}\` não é um Ticket. Use a referência, como \`acme/app#41\`, ou o endereço da issue.`;
const notAnIdentity = (value: string) =>
  `\`${value}\` não é a identidade de um comando. Use uma como \`${id}\`.`;
const notAWork = (value: string) =>
  `\`${value}\` não é um Trabalho. Use o Ticket e, se quiser, o número do Trabalho, como \`acme/app#41 w2\`, ou o UUID.`;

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
    { line: "factory definition 9f3a", problem: "Não entendi `9f3a`." },
    { line: "factory definition check 9f3a 1c0e", problem: "Não entendi `1c0e`." },
    { line: "factory definition apply", problem: "Falta o commit." },
    { line: `factory definition --id ${id} apply`, problem: "Falta o commit." },
    { line: `factory definition check --id ${id}`, problem: "`--id` não vale aqui." },
    { line: "factory definition --limit 5", problem: "`--limit` não vale aqui." },
    { line: "factory definition check --limit 5", problem: "`--limit` não vale aqui." },
    {
      line: "factory config --history --limit 5",
      problem: "`--limit` não vale aqui.",
      help: ofConfig,
    },
    { line: "factory definition --history --limit", problem: "`--limit` precisa de um valor." },
    { line: "factory definition --history --limit 0", problem: notALimit("0") },
    { line: "factory definition --history --limit 1001", problem: notALimit("1001") },
    { line: "factory definition --history --limit=-1", problem: notALimit("-1") },
    { line: "factory definition --history --limit 5x", problem: notALimit("5x") },
    { line: "factory ticket --source", problem: "`--source` precisa de um valor.", help: ofTicket },
    {
      line: "factory ticket acme/app#41 --source app",
      problem: "`--source` não vale aqui.",
      help: ofTicket,
    },
    { line: "factory status --source app", problem: "`--source` não vale aqui.", help: ofStatus },
    ...[
      "41",
      "#41",
      "acme/app",
      "app#41",
      "acme/app#0",
      "acme/app#41x",
      "x/acme/app#41",
      "https://github.com/acme/app/pull/41",
      "https://example.com/acme/app/issues/41",
    ].map((value) => ({
      line: `factory ticket ${value}`,
      problem: notATicket(value),
      help: ofTicket,
    })),
    ...[
      { line: "factory work --limit 5", problem: "`--limit` não vale aqui." },
      { line: "factory work --ended --limit 0", problem: notALimit("0") },
      { line: "factory work acme/app#41 --ended", problem: "`--ended` não vale aqui." },
      { line: "factory work acme/app#41 w0", problem: "Não entendi `w0`." },
      { line: "factory work acme/app#41 w2 w3", problem: "Não entendi `w3`." },
      { line: "factory work acme/app#41 export", problem: "Falta a pasta." },
      { line: "factory work acme/app#41 export a b", problem: "Não entendi `b`." },
      { line: "factory work export /tmp", problem: notAWork("export") },
      { line: "factory work w2", problem: notAWork("w2") },
      { line: "factory work 7c2e1b90", problem: notAWork("7c2e1b90") },
      { line: `factory work ${unit} w2`, problem: notAWork(`${unit} w2`) },
    ].map((each) => ({ ...each, help: ofWork })),
    {
      line: "factory resource verify",
      problem: "Falta a identidade do Recurso.",
      help: ofResource,
    },
    { line: "factory resource 5c1e check", problem: "Não entendi `check`.", help: ofResource },
    { line: "factory resource 5c1e verify 9d2a", problem: "Não entendi `9d2a`.", help: ofResource },
    {
      line: "factory session export a.jsonl",
      problem: "Falta a identidade da Sessão.",
      help: ofSession,
    },
    { line: "factory session 5b0c export", problem: "Falta o arquivo.", help: ofSession },
    {
      line: "factory session 5b0c export a.jsonl b.jsonl",
      problem: "Não entendi `b.jsonl`.",
      help: ofSession,
    },
    {
      line: "factory session 5b0c export -a.jsonl",
      problem: "`-a` não vale aqui.",
      help: ofSession,
    },
    { line: "factory ticket cancel", problem: notATicket("cancel"), help: ofTicket },
    { line: "factory ticket #41 cancel", problem: notATicket("#41"), help: ofTicket },
    {
      line: "factory ticket acme/app#41x check",
      problem: notATicket("acme/app#41x"),
      help: ofTicket,
    },
    {
      line: "factory ticket acme/app#41 a1 --now",
      problem: "`--now` não vale aqui.",
      help: ofTicket,
    },
  ])("`$line`", async ({ line, problem, help }) => {
    const { asked, run } = installation();
    const err = `${problem}\n\n${help ?? (line.startsWith("factory definition") ? ofDefinition : general)}`;
    expect(await run(line)).toEqual({ kind: "done", code: 2, out: "", err });
    expect(asked).toEqual([]);
  });

  test.for([
    { line: "factory records", help: ofRecords },
    { line: "factory resource", help: ofResource },
    { line: "factory resource 5c1e", help: ofResource },
    { line: "factory session 5b0c", help: ofSession },
    { line: `factory resource --id ${id} 5c1e`, help: ofResource },
    // Half of a line that the CLI wrote: another problem would hide what is missing.
    { line: `factory records --id ${id}`, help: ofRecords },
    { line: `factory config --id ${id}`, help: ofConfig },
  ])("`$line`, which lacks the act", async ({ line, help }) => {
    const { asked, run } = installation();
    expect(await run(line)).toEqual({ kind: "done", code: 2, out: "", err: help });
    expect(asked).toEqual([]);
  });
});
