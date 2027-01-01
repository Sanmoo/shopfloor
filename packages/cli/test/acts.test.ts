import type { Change, Problem } from "@factory/administration/api/types";
import { installationPreparationStandIn } from "@factory/administration/api-test/installation-preparation";
import { describe, expect, test } from "vitest";
import type { Opened } from "../src/module.ts";
import { installation } from "./cli.ts";

type Installation = ReturnType<typeof installation>;

const change = (path: string, before: string | null, after: string | null): Change => ({
  path,
  before,
  after,
});
const changes = [change("timeZone", "UTC", "America/Sao_Paulo"), change("limits.x", null, "5")];
const problem = (path: string | null, line: number | null, affected: string[] = []): Problem => ({
  code: "invalid-value",
  path,
  line,
  message: "O valor não serve.",
  fix: "Use outro.",
  affected,
});
const problems = [
  problem("timeZone", null),
  problem(null, 12),
  problem(null, null, ["acme/app#41 w1", "acme/app#57 w1"]),
];
const ofChanges = `\
Item      Antes  Depois
timeZone  UTC    America/Sao_Paulo
limits.x  —      5
`;
const ofProblems = `\
Onde            Problema            Como corrigir
timeZone        O valor não serve.  Use outro.
config.yaml:12  O valor não serve.  Use outro.
—               O valor não serve.  Use outro. Afeta: acme/app#41 w1, acme/app#57 w1.
`;
const id = "1-6a3f0c52-0d3b-4d0e-9f57-3c1f2f0a7b11";
const old = "0-c92e4f1a-7b06-4a7e-b8a3-20d6e1f4a333";
const refusal = "O `config.yaml` não pode ser aplicado. Nada mudou.\n";
const same = "O `config.yaml` é igual à Configuração vigente.\n";
const reason = "ele não abre";
const unreadable = "O `config.yaml` não pode ser lido: ele não abre.\n";
const conflict = `A identidade ${id} já foi usada com outro comando. Nada mudou. Para dar um comando novo, repita sem \`--id\`.\n`;
const staleEpoch = `A identidade ${old} é de antes da última restauração. Nada mudou. Confira a situação e, se ainda quiser, repita sem \`--id\`.\n`;
const missing = "O `config.yaml` não pode ser lido: ele não abre. Rode `factory setup`.\n";
const running = "Pare o Controlador antes: `factory stop`.\n";

describe("what a context answers goes to the standard output, with its code", () => {
  test.for<{
    line: string;
    name: string;
    given?: (installation: Installation) => unknown;
    code?: number;
    out: string;
  }>([
    {
      line: "factory config check",
      name: "acceptable",
      given: ({ configurationApplication }) =>
        (configurationApplication.file = { kind: "acceptable", changes }),
      out: `O \`config.yaml\` pode ser aplicado.\n\n${ofChanges}\nPara aplicar: \`factory config apply\`.\n`,
    },
    { line: "factory config check", name: "nothing-to-apply", out: same },
    {
      line: "factory config check",
      name: "refused",
      given: ({ configurationApplication }) =>
        (configurationApplication.file = { kind: "refused", problems, changes }),
      code: 2,
      out: `${refusal}\n${ofProblems}\n${ofChanges}`,
    },
    {
      line: "factory config check",
      name: "refused, without changes",
      given: ({ configurationApplication }) =>
        (configurationApplication.file = { kind: "refused", problems, changes: [] }),
      code: 2,
      out: `${refusal}\n${ofProblems}`,
    },
    {
      line: "factory config check",
      name: "unreadable",
      given: ({ configurationApplication }) =>
        (configurationApplication.file = { kind: "unreadable", reason }),
      code: 2,
      out: unreadable,
    },
    {
      line: "factory config check",
      name: "missing",
      given: ({ configurationApplication }) =>
        (configurationApplication.file = { kind: "missing", reason }),
      code: 2,
      out: missing,
    },
    {
      line: "factory config apply",
      name: "applied",
      given: ({ configurationApplication }) =>
        (configurationApplication.file = { kind: "acceptable", changes }),
      out: `Aplicado. A Configuração vigente é a revisão 1.\n\n${ofChanges}\nPara ver a situação: \`factory status\`.\n`,
    },
    { line: "factory config apply", name: "nothing-to-apply", out: same },
    {
      line: "factory config apply",
      name: "refused",
      given: ({ configurationApplication }) =>
        (configurationApplication.file = { kind: "refused", problems, changes }),
      code: 2,
      out: `${refusal}\n${ofProblems}\n${ofChanges}`,
    },
    {
      line: "factory config apply",
      name: "unreadable",
      given: ({ configurationApplication }) =>
        (configurationApplication.file = { kind: "unreadable", reason }),
      code: 2,
      out: unreadable,
    },
    {
      line: "factory config apply",
      name: "missing",
      given: ({ configurationApplication }) =>
        (configurationApplication.file = { kind: "missing", reason }),
      code: 2,
      out: missing,
    },
    {
      line: `factory config --id ${id} apply`,
      name: "conflict",
      given: ({ configurationApplication }) => configurationApplication.elsewhere.add(id),
      code: 2,
      out: conflict,
    },
    { line: `factory config --id ${old} apply`, name: "stale-epoch", code: 2, out: staleEpoch },
    {
      line: "factory stop",
      name: "stopping",
      out: "A parada começou. O Controlador sai quando nada mais estiver rodando e o progresso estiver guardado. Veja o que falta: `factory status`.\n",
    },
    {
      line: "factory stop",
      name: "not-running",
      given: ({ installationControl }) => (installationControl.mode = "cli"),
      out: "O Controlador já está parado.\n",
    },
    {
      line: `factory stop --id ${id}`,
      name: "conflict",
      given: ({ installationControl }) => installationControl.elsewhere.add(id),
      code: 2,
      out: conflict,
    },
    { line: `factory stop --id ${old}`, name: "stale-epoch", code: 2, out: staleEpoch },
    {
      line: "factory records close",
      name: "closed",
      given: ({ installationControl }) => (installationControl.mode = "cli"),
      out: "Os registros estão encerrados. O Controlador não parte mais com eles.\n",
    },
    {
      line: "factory records close",
      name: "closed, with commits that were never published",
      given: ({ installationControl }) => {
        installationControl.mode = "cli";
        installationControl.unpublished = ["1c0e", "9d2a"];
      },
      out: `\
Os registros estão encerrados. O Controlador não parte mais com eles.

Estes Trabalhos têm commits que nunca foram publicados, ou a Factory não sabe se o envio chegou. Para guardar cada um:

  factory work 1c0e export <pasta>
  factory work 9d2a export <pasta>
`,
    },
    {
      line: "factory records close",
      name: "pending",
      given: ({ installationControl }) => {
        installationControl.mode = "cli";
        installationControl.waiting = [
          {
            participant: "resources",
            answer: "pending",
            items: [
              { subject: "Sandbox S3", cause: "o provedor não confirmou o fim", action: "Espere." },
              { subject: "Sandbox S4", cause: "ainda em uso", action: "Encerre-a." },
            ],
            reason: null,
          },
          {
            participant: "execution",
            answer: "inconclusive",
            items: [],
            reason: "o registro não pode ser lido",
          },
          { participant: "steering", answer: "not-asked", items: [], reason: null },
          { participant: "retrospective", answer: "not-asked", items: [], reason: null },
        ];
      },
      code: 3,
      out: `\
Ainda não dá para encerrar. Falta:

Contexto       Situação             O quê                                       O que fazer
Recursos       falta                Sandbox S3: o provedor não confirmou o fim  Espere.
Recursos       falta                Sandbox S4: ainda em uso                    Encerre-a.
Execução       sem conclusão        o registro não pode ser lido                —
Condução       ainda não respondeu  —                                           —
retrospective  ainda não respondeu  —                                           —
`,
    },
    { line: "factory records close", name: "controller-running", code: 2, out: running },
    {
      line: `factory records --id ${id} close`,
      name: "conflict",
      given: ({ installationControl }) => installationControl.elsewhere.add(id),
      code: 2,
      out: conflict,
    },
    { line: `factory records --id ${old} close`, name: "stale-epoch", code: 2, out: staleEpoch },
    {
      line: "factory records reopen",
      name: "reopened",
      given: ({ installationControl }) => (installationControl.mode = "cli"),
      out: "Os registros foram reabertos. Para continuar: `factory run`.\n",
    },
    { line: "factory records reopen", name: "controller-running", code: 2, out: running },
    {
      line: `factory records --id ${id} reopen`,
      name: "conflict",
      given: ({ installationControl }) => installationControl.elsewhere.add(id),
      code: 2,
      out: conflict,
    },
    { line: `factory records --id ${old} reopen`, name: "stale-epoch", code: 2, out: staleEpoch },
    {
      line: "factory resource 5c1e verify",
      name: "accepted",
      given: ({ resourceActs }) => resourceActs.resources.set("5c1e", "open"),
      out: "A Factory vai ler o provedor de novo. O que não se resolver continua em `factory problem`.\n",
    },
    {
      line: "factory resource 5c1e verify",
      name: "already-settled",
      given: ({ resourceActs }) => resourceActs.resources.set("5c1e", "over"),
      out: "Isso já está resolvido.\n",
    },
    {
      line: "factory resource 5c1e verify",
      name: "unknown-resource",
      code: 2,
      out: "Não existe o Recurso 5c1e.\n",
    },
    {
      line: `factory resource --id ${id} 5c1e verify`,
      name: "conflict",
      given: async ({ resourceActs }) => {
        await resourceActs.verifyAgain({ command: { id, author: "ops" }, resource: "9d2a" });
      },
      code: 2,
      out: conflict,
    },
    {
      line: `factory resource 5c1e verify --id ${old}`,
      name: "stale-epoch",
      code: 2,
      out: staleEpoch,
    },
  ])("`$line`: $name", async ({ line, given, code = 0, out }) => {
    const one = installation();
    await given?.(one);
    expect(await one.run(line)).toMatchObject({ kind: "done", code, out });
    expect(one.state.stillOpen).toBe(0);
  });
});

describe("`factory setup`", () => {
  const next = "Preencha `config.yaml` e rode `factory config check`.\n";

  test.for([
    {
      name: "a new Installation",
      root: [],
      out: `Criado em \`/srv/factory\`: credentials, config.yaml.\n${next}`,
    },
    {
      name: "only the file was there",
      root: ["config.yaml"],
      out: `Criado em \`/srv/factory\`: credentials.\nJá existia: config.yaml.\n${next}`,
    },
    {
      name: "again",
      root: ["credentials", "config.yaml"],
      out: `Já existia: credentials, config.yaml.\n${next}`,
    },
  ])("$name", async ({ root, out }) => {
    const { asked, run } = installation();
    const files = new Map(root.map((path) => [path, null]));
    const preparation = installationPreparationStandIn(107, files);
    const done = { kind: "done", code: 0, out, err: "" };
    expect(await run("factory setup", { preparation })).toEqual(done);
    expect(asked).toEqual([]);
  });

  test("the path of the root is too long", async () => {
    const { run } = installation();
    const preparation = installationPreparationStandIn(121);
    const out =
      "O caminho da Instalação é longo demais: o do socket teria 121 bytes, e o limite é 107. Mova a Instalação.\n";
    const done = { kind: "done", code: 2, out, err: "" };
    expect(await run("factory setup", { preparation })).toEqual(done);
  });
});

describe("factory session", () => {
  const conversation = "one line of a conversation\n";
  const begin = () => {
    const place = installation();
    const { kept, files, folders, closed } = place.runSessions;
    kept.set("5b0c", { content: conversation });
    kept.set("altered", { code: "session-altered" });
    kept.set("unreadable", { code: "session-unreadable" });
    folders.add("/home/ops").add("/srv/kept");
    files.set("/home/ops/old.jsonl", "of somebody else");
    folders.add("/home/closed");
    closed.add("/home/closed");
    return place;
  };

  test.for([
    { line: "factory session 5b0c export a.jsonl", into: "/home/ops/a.jsonl" },
    { line: "factory session 5b0c export ../../srv/kept/a.jsonl", into: "/srv/kept/a.jsonl" },
    { line: "factory session 5b0c export /srv/kept/a.jsonl", into: "/srv/kept/a.jsonl" },
    { line: "factory session 5b0c export -- -a.jsonl", into: "/home/ops/-a.jsonl" },
  ])("`$line` writes in $into", async ({ line, into }) => {
    const { runSessions, run } = begin();
    const out = `Sessão gravada em ${into}, em JSONL.\n`;
    expect(await run(line)).toEqual({ kind: "done", code: 0, out, err: "" });
    expect(runSessions.files.get(into)).toBe(conversation);
  });

  test.for([
    {
      line: "factory session 5b0c export old.jsonl",
      said: "/home/ops/old.jsonl já existe, e a Factory não o substitui.",
    },
    {
      line: "factory session 5b0c export none/a.jsonl",
      said: "A pasta de /home/ops/none/a.jsonl não existe.",
    },
    { line: "factory session 9d2a export a.jsonl", said: "Não há essa Sessão." },
    {
      line: "factory session altered export a.jsonl",
      said: "A Sessão guardada foi alterada, e a Factory não a entrega.",
    },
    {
      line: "factory session unreadable export a.jsonl",
      said: "A Sessão guardada não pode ser lida.",
    },
    {
      line: "factory session 5b0c export ../closed/a.jsonl",
      code: 1,
      said: "Não deu para gravar em /home/closed/a.jsonl: EACCES: permission denied. Nada foi gravado.",
    },
  ])("`$line` writes nothing", async ({ line, code = 2, said }) => {
    const { runSessions, run } = begin();
    expect(await run(line)).toEqual({ kind: "done", code, out: `${said}\n`, err: "" });
    expect([...runSessions.files]).toEqual([["/home/ops/old.jsonl", "of somebody else"]]);
  });
});

test.for<{
  name: string;
  opened: Extract<Opened, { kind: "declared" }>;
  code: number;
  out: string;
}>([
  {
    name: "it serves, and there are no records",
    opened: { kind: "declared", archives: false, answer: { kind: "valid" } },
    code: 0,
    out: "O `config.yaml` pode ser aplicado. Para criar os registros: `factory config apply`.\n",
  },
  {
    name: "it serves, and there are ended records of another Release",
    opened: { kind: "declared", archives: true, answer: { kind: "valid" } },
    code: 0,
    out: "O `config.yaml` serve a esta Release. Para partir: `factory run`.\n",
  },
  {
    name: "refused",
    opened: { kind: "declared", archives: false, answer: { kind: "refused", problems } },
    code: 2,
    out: `${refusal}\n${ofProblems}`,
  },
  {
    name: "unreadable",
    opened: { kind: "declared", archives: false, answer: { kind: "unreadable", reason } },
    code: 2,
    out: unreadable,
  },
  {
    name: "missing",
    opened: { kind: "declared", archives: false, answer: { kind: "missing", reason } },
    code: 2,
    out: missing,
  },
])("only the `config.yaml` was checked: $name", async ({ opened, code, out }) => {
  const { run } = installation();
  const done = { kind: "done", code, out, err: "" };
  expect(await run("factory config check", { opened })).toEqual(done);
});
