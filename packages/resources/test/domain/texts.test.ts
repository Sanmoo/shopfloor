import { describe, expect, test } from "vitest";
import type { IssueCode } from "../../src/api/resource-attention.ts";
import type { ReasonCode } from "../../src/api/types.ts";
import type { Cause } from "../../src/domain/blocked.ts";
import { blockedIssues, issuesOf, meanwhile } from "../../src/domain/issue.ts";
import { beginLooks, beginLooksLater } from "../../src/domain/looks.ts";
import { reasonOf, type Waiting } from "../../src/domain/reason.ts";
import { born, type Resource } from "../../src/domain/resource.ts";

const owner = { type: "work", unit: "W1" } as const;
const image = { image: "m1", preparation: 1 };
const since = "2026-12-28T22:00:00.000Z";
const later = "2026-12-28T22:10:00.000Z";
const account = { project: "prj_123", region: "us-east-1" };
const requested = born("S1", { id: "r1", owner, slot: "s1", image }, "$&", null);
const uncertain: Resource = {
  ...requested,
  creation: { ...account, at: since },
  looks: beginLooksLater(since),
};
const created: Resource = { ...uncertain, instance: "i-7", isReady: true };

const reasons: Readonly<Record<ReasonCode, string>> = {
  "no-slot": "Todas as Vagas estão ocupadas.",
  withheld: "A Instalação está parando.",
  "not-configured": "A Instalação não tem Configuração vigente.",
  "use-open": "Execução ainda usa a Sandbox.",
  "preservation-open": "O progresso ainda não está guardado.",
  "creation-uncertain": "O provedor não confirmou se a Sandbox foi criada.",
  "cessation-unconfirmed": "O provedor não confirmou o fim da Sandbox.",
  constructing: "A imagem está sendo construída.",
  verifying: "A imagem está sendo verificada.",
  creating: "A Sandbox está sendo criada.",
  "previous-not-ceased": "A Sandbox anterior deste Dono ainda não teve o fim confirmado.",
  "provider-silent": "O provedor não respondeu.",
  "provider-limit": "O provedor recusou por cota, crédito ou armazenamento.",
  "key-missing": "O arquivo da chave do Provedor $& falta ou não é privado.",
  "other-account": "A chave do Provedor $& é de outra conta.",
  "key-refused": "O Provedor $& recusou a chave.",
  "provider-failure": "O provedor falhou.",
  "not-operable": "A Sandbox nasceu e não respondeu no prazo.",
  recovered: "A criação ficou sem resposta. A Sandbox foi encontrada e encerrada.",
  "step-lost": "A Sandbox que preparava a imagem parou antes do fim.",
  vanished: "A Sandbox não existe mais.",
  "invalid-request": "O provedor recusou o pedido como inválido.",
  "not-usable": "A Sandbox não aceita mais operações.",
};

/** What the team reads of each one, in the provider `$&`, of the sandbox S1. */
const issues: Readonly<Record<IssueCode, { message: string; action: string }>> = {
  "sandbox-cessation-unconfirmed": {
    message: "Uma Sandbox que ninguém mais usa pode continuar ligada, com custo, e segura a Vaga.",
    action:
      "No painel da Lizard, na conta do Provedor $&, encerre a Sandbox com `S1` na etiqueta `resource`. Depois, peça nova verificação.",
  },
  "sandbox-creation-uncertain": {
    message: "Uma Sandbox pode ter sido criada sem a Factory saber. Se existe, tem custo.",
    action:
      "No painel da Lizard, na conta do Provedor $&, procure a Sandbox com `S1` na etiqueta `resource` e, se existir, encerre-a. Depois, peça nova verificação.",
  },
  "sandbox-state-unknown": {
    message: "A Factory não consegue ler a situação de uma Sandbox.",
    action:
      "Não encerre a Sandbox com `S1` na etiqueta `resource`: pode haver trabalho nela. Veja se o Provedor $& está no ar. A Factory confere de novo sozinha; para não esperar, peça nova verificação.",
  },
  "sandbox-creation-blocked": {
    message: "O Provedor $& recusa criar Sandboxes, por cota, crédito ou armazenamento.",
    action:
      "Veja o plano, o crédito e o armazenamento no painel da Lizard. A Factory tenta de novo sozinha.",
  },
  "image-construction-blocked": {
    message: "O Provedor $& recusa construir imagens, por cota, crédito ou armazenamento.",
    action:
      "Veja o plano, o crédito e o armazenamento no painel da Lizard. A Factory tenta de novo sozinha.",
  },
};
const ofKey: Readonly<
  Record<Exclude<Cause, "provider-limit" | "provider-silent">, { message: string; action: string }>
> = {
  "key-missing": {
    message: "O arquivo da chave do Provedor $& falta ou não é privado.",
    action: "Corrija o arquivo em `credentials/`. A Factory tenta de novo sozinha.",
  },
  "other-account": {
    message: "A chave do Provedor $& é de outra conta.",
    action: "Volte à chave da conta que a Factory já usava. A Factory tenta de novo sozinha.",
  },
  "key-refused": {
    message: "O Provedor $& recusou a chave.",
    action: "Troque o arquivo em `credentials/`. A Factory tenta de novo sozinha.",
  },
};

test("the text of every reason, with the provider as the team named it", () => {
  const codes = Object.keys(reasons) as ReasonCode[];
  for (const code of codes) expect(reasonOf(code, "$&")).toEqual({ code, text: reasons[code] });
});

const looked: Readonly<Partial<Record<IssueCode, Resource>>> = {
  "sandbox-cessation-unconfirmed": {
    ...created,
    looks: null,
    ending: { reason: "vanished", looks: beginLooks(since), sendings: [] },
  },
  "sandbox-creation-uncertain": uncertain,
  "sandbox-state-unknown": created,
};

test.each(Object.entries(looked))(
  "%s: after 10 minutes, and with a problem of the key the text is of the key",
  (name, resource) => {
    const code = name as IssueCode;
    const issue = { code, since, owner, target: { type: "resource", id: "S1" } };
    expect(issuesOf(resource, "2026-12-28T22:09:59.999Z")).toEqual([]);
    expect(issuesOf(resource, later)).toEqual([{ ...issue, ...issues[code] }]);
    // What was not a problem of the key does not change it.
    const others: readonly Waiting[] = ["provider-silent", "withheld", "provider-limit"];
    for (const waiting of others) {
      expect(issuesOf({ ...resource, waiting }, later)).toEqual([{ ...issue, ...issues[code] }]);
    }
    for (const [waiting, text] of Object.entries(ofKey)) {
      const held = { ...resource, waiting: waiting as Waiting };
      expect(issuesOf(held, later)).toEqual([{ ...issue, ...text }]);
    }
    expect(issuesOf({ ...resource, outcome: "vanished" }, later)).toEqual([]);
  },
);

describe("what to do meanwhile, for whoever waits for its end", () => {
  const ending = looked["sandbox-cessation-unconfirmed"]!;
  const asked = { ...ending, ending: { ...ending.ending!, sendings: [since] } };
  const more = "Passados 10 minutos, `factory problem` diz o que mais fazer.";
  const lookNow = `A Factory lê o provedor de novo em 2026-12-28 22:00 UTC. Para ler agora, rode \`factory resource S1 verify\`. ${more}`;
  test.for([
    { name: "asked to stop", resource: asked, text: lookNow },
    { name: "perhaps created", resource: uncertain, text: lookNow },
    { name: "that does not answer", resource: created, text: lookNow },
    {
      name: "that nobody asked to stop yet, which no reading ends",
      resource: ending,
      text: `Falta mandar encerrar a Sandbox, e a Factory tenta de novo em 2026-12-28 22:00 UTC. ${more}`,
    },
  ])("one $name; with a problem of the key, what solves it", ({ resource, text }) => {
    for (const waiting of [null, "provider-silent", "withheld", "provider-limit"] as const)
      expect(meanwhile({ ...resource, waiting })).toBe(text);
    for (const [waiting, { action }] of Object.entries(ofKey))
      expect(meanwhile({ ...resource, waiting: waiting as Waiting })).toBe(action);
  });
});

test("nothing is looked for in a sandbox that waits to be created, or that runs", () => {
  for (const resource of [requested, { ...created, looks: null }]) {
    expect(issuesOf(resource, later)).toEqual([]);
    expect(meanwhile(resource)).toBe(
      "A Factory continua sozinha. Se demorar, veja `factory problem`.",
    );
  }
});

const blockedCodes = ["sandbox-creation-blocked", "image-construction-blocked"] as const;
test.each(blockedCodes)("%s: the text of each cause", (code) => {
  const silent = {
    message: "O Provedor $& não responde.",
    action: "Veja se ele está fora do ar. A Factory tenta de novo sozinha.",
  };
  const textsOf = { ...ofKey, "provider-limit": issues[code], "provider-silent": silent };
  for (const [cause, text] of Object.entries(textsOf)) {
    const blocked = { cause: cause as Cause, since };
    expect(blockedIssues(code, [{ provider: "$&", blocked }], later)).toEqual([
      { code, ...text, since, owner: null, target: null },
    ]);
  }
});

test("one of each provider, with the last cause, since the first time it was met", () => {
  const at = (minute: number) => `2026-12-28T22:0${minute}:00.000Z`;
  const stuck = (provider: string, cause: Cause, minute: number) => ({
    provider,
    blocked: { cause, since: at(minute) },
  });
  expect(
    blockedIssues(
      "sandbox-creation-blocked",
      [
        stuck("a", "provider-limit", 4),
        stuck("b", "key-refused", 5),
        stuck("a", "key-missing", 1),
        stuck("a", "provider-limit", 3),
        // It does not count yet, and hides nothing.
        stuck("a", "provider-silent", 6),
      ],
      later,
    ),
  ).toMatchObject([
    { message: expect.stringContaining("O Provedor a recusa criar"), since: at(3) },
    { message: "O Provedor b recusou a chave.", since: at(5) },
  ]);
});
