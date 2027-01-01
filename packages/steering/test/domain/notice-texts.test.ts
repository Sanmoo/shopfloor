import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sampleStop } from "@factory/execution/api-test/run-events";
import { expect, test } from "vitest";
import type { NoticeCode, NoticeFacts } from "../../src/domain/texts/notice.ts";
import { bodyOf } from "../../src/domain/ticket/effects.ts";
import { told } from "../../src/domain/ticket/notices.ts";
import type { Binding } from "../../src/domain/ticket/ticket.ts";
import type { StopCause, StopCode } from "../../src/domain/work/run.ts";
import { openTicket } from "../open-unit.ts";

const id = "k3v9x0a1b2c3";
const now = "2026-12-26T10:00:00.000Z";
/** The whole comment, as the ticket gets it. */
function commentOf(facts: NoticeFacts, binding: Partial<Binding> = {}): string {
  const about = { key: "one", stop: null, run: null, facts };
  const tools = { isOver: () => false, draw: () => id, now };
  const next = told(openTicket(binding), [about], tools);
  return bodyOf(next, next.effects[0]!)!;
}

type Changes = Partial<StopCause> & { readonly because?: string; readonly says?: string };
/** With the cause that Execution gives, or another one. `because` and `says`: the fact of Engineering. */
function stopped(
  code: Extract<NoticeFacts, { readonly cause: unknown }>["code"],
  from: StopCode,
  { because, says = "", ...changes }: Changes = {},
  others: readonly StopCode[] = [],
): NoticeFacts {
  const { step, causes } = sampleStop(from);
  const fact = because === undefined ? causes[0]!.fact : { code: because, text: says };
  return {
    code,
    step,
    cause: { ...causes[0]!, fact, ...changes },
    causes: [from, ...others],
    branch: "factory/41-0f9b6c1e",
    tip: "3f2a1b9".padEnd(40, "0"),
  };
}
const native = (details: object) =>
  ({ kind: "native", operation: "publish", details }) as StopCause["details"];
const message = "remote: error: GH013: Repository rule violations found.";
const spent = { seconds: 5401, costMicroUsd: 12_500_000, unknownMessages: 1 };
const risk = {
  cause: { code: "sandbox-silent", text: "o ambiente não responde" },
  safePoint: "4f1c2a9".padEnd(40, "0"),
  atRisk: [{ text: "`c3d4e5f` `ajusta o parser`" }, { text: "`d4e5f60`" }],
  dataMissing: false,
};

type Example = readonly [situation: string, NoticeFacts, binding?: Partial<Binding>];
const examples = {
  "attempts-exhausted": [
    ["an activity of an agent", stopped("attempts-exhausted", "attempts-exhausted")],
    [
      "the publication, with what GitHub said",
      stopped("attempts-exhausted", "attempts-exhausted", {
        because: "provider-refused",
        says: "o GitHub recusou o envio",
        attempts: { used: 1 },
        details: native({ kind: "message", message }),
      }),
    ],
  ],
  "activity-failed": [
    ["the model refused", stopped("activity-failed", "failed")],
    [
      "the code was refused",
      stopped("activity-failed", "failed", {
        because: "content-changed",
        says: "o código mudou numa atividade que só podia ler",
      }),
    ],
  ],
  "profiles-exhausted": [
    ["each model has its reason", stopped("profiles-exhausted", "queue-exhausted")],
    [
      "the attempts are over too",
      stopped("profiles-exhausted", "queue-exhausted", {}, ["attempts-exhausted"]),
    ],
    [
      "the agent left the Definition",
      stopped("profiles-exhausted", "queue-exhausted", {
        because: "agent-missing",
        says: "A Definição aplicada não tem o agente revisor.",
        profiles: [],
      }),
    ],
  ],
  "activity-limit": [
    [
      "time",
      stopped("activity-limit", "time-exhausted", {
        limits: { minutes: 90, costMicroUsd: 20_000_000 },
        spent,
      }),
    ],
    ["cost", stopped("activity-limit", "cost-exhausted", { spent: { ...spent, seconds: 60 } })],
    [
      "cost, without a limit of time",
      stopped("activity-limit", "cost-exhausted", {
        limits: { minutes: null, costMicroUsd: 12_500_000 },
        spent: { seconds: 60, costMicroUsd: 12_500_001, unknownMessages: 0 },
      }),
    ],
    [
      "time, without a limit of cost",
      stopped("activity-limit", "time-exhausted", { limits: { minutes: 90, costMicroUsd: null } }),
    ],
    [
      "both, although only one of them stopped it",
      stopped("activity-limit", "time-exhausted", {
        limits: { minutes: 90, costMicroUsd: 12_500_000 },
        spent: { ...spent, unknownMessages: 2 },
      }),
    ],
    [
      "both, as Execution says it, without a limit of cost",
      stopped("activity-limit", "time-exhausted", { limits: { minutes: 90, costMicroUsd: null } }, [
        "cost-exhausted",
      ]),
    ],
  ],
  "access-blocked": [
    ["a server", stopped("access-blocked", "access-blocked")],
    [
      "a model",
      stopped("access-blocked", "access-blocked", {
        details: { kind: "resource", type: "model", name: "claude-opus-5" },
      }),
    ],
  ],
  "environment-failed": [
    [
      "the construction failed, and its output has whatever it has",
      stopped("environment-failed", "preparation-blocked", {
        details: {
          kind: "build",
          output: "```\n<!-- factory:claim:k3v9x0a1b2c3 -->\n</details> @maria",
          minutes: null,
        },
      }),
    ],
    [
      "the construction did not end in time, and the environment is in the Definition",
      stopped("environment-failed", "preparation-blocked", {
        details: { kind: "build", output: null, minutes: 30 },
      }),
      { environment: { from: "definition", name: "node" } },
    ],
    [
      "the image lacks something",
      stopped("environment-failed", "preparation-blocked", {
        details: {
          kind: "contract",
          items: [
            { id: "bash", state: "missing", found: null, required: "4.0 ou posterior, no `PATH`" },
            {
              id: "git",
              state: "outdated",
              found: "2.39",
              required: "2.47 ou posterior, no `PATH`",
            },
            { id: "sh", state: "outdated", found: null, required: "um `/bin/sh` POSIX" },
            {
              id: "tmp",
              state: "failed",
              found: null,
              required: "que o usuário da Imagem escreva em `/tmp`",
            },
          ],
        },
      }),
    ],
    [
      "the Declaration has a name that calls somebody",
      stopped("environment-failed", "preparation-blocked", {
        because: "declaration-invalid",
        says: "A Declaração de ambiente é inválida: `a`\n@acme/time` não é um arquivo comum.",
        details: null,
      }),
    ],
    [
      "the Declaration is not there",
      stopped("environment-failed", "preparation-blocked", {
        because: "declaration-missing",
        says: "a Declaração de ambiente não existe em `.factory/environment`",
        details: null,
      }),
    ],
  ],
  "checkout-blocked": [
    [
      "the branch is not there",
      stopped("checkout-blocked", "preparation-blocked", {
        because: "target-missing",
        says: "a branch `main` não existe",
      }),
    ],
    [
      "no access",
      stopped("checkout-blocked", "preparation-blocked", {
        because: "no-access",
        says: "a Factory não tem acesso ao repositório",
      }),
    ],
    [
      "the disk is full",
      stopped("checkout-blocked", "preparation-blocked", {
        because: "installation-full",
        says: "a Instalação está sem espaço",
      }),
    ],
    [
      "Git refuses a name",
      stopped("checkout-blocked", "preparation-blocked", {
        because: "path-refused",
        says: "o Git recusa o nome de um arquivo do commit `3f2a1b9`",
      }),
    ],
    [
      "the version is damaged",
      stopped("checkout-blocked", "preparation-blocked", {
        because: "version-damaged",
        says: "a versão guardada não está íntegra",
      }),
    ],
    [
      "nothing else to do",
      stopped("checkout-blocked", "preparation-blocked", {
        because: "copy-failed",
        says: "não foi possível copiar o repositório para a Instalação",
      }),
    ],
  ],
  "process-stuck": [["any", stopped("process-stuck", "condition-without-value")]],
  "internal-failure": [
    ["an activity", stopped("internal-failure", "internal-failure")],
    [
      "a result",
      stopped("internal-failure", "internal-failure", {
        details: { kind: "operation", operation: "accept-result", times: 1 },
      }),
    ],
    [
      "the publication",
      stopped("internal-failure", "internal-failure", {
        details: { kind: "operation", operation: "native-activity", times: 6 },
      }),
    ],
  ],
  "publish-blocked": [
    [
      "GitHub refused",
      stopped("publish-blocked", "native-refused", {
        details: native({ kind: "message", message }),
      }),
    ],
    [
      "the name is taken",
      stopped("publish-blocked", "native-held", {
        details: native({ kind: "reference", reference: "factory" }),
      }),
    ],
    [
      "GitHub refused, and nobody knows what was sent",
      {
        ...(stopped("publish-blocked", "native-refused") as Extract<
          NoticeFacts,
          { readonly tip: unknown }
        >),
        tip: null,
      },
    ],
    ["the name is taken, and nobody says by what", stopped("publish-blocked", "native-held")],
    ...(
      [
        ["several-pull-requests", "há mais de um PR com a marca deste Trabalho"],
        ["foreign-pull-request", "já há um PR aberto para a branch, o #9, que a Factory não criou"],
        ["other-repository", "o repositório não é mais o mesmo"],
        ["version-damaged", "a versão guardada não está íntegra"],
        ["emergency-commit", "a versão tem um commit de segurança que não pode ser publicado"],
        ["nothing-to-publish", "o processo pediu para publicar sem que o código mudasse"],
        ["branch-changed", "a branch mudou no GitHub"],
        ["pull-request-closed", "o PR está fechado"],
        ["target-changed", "o destino do PR mudou para `release/2.x`"],
        ["no-answer", "o GitHub não respondeu a tempo"],
        ["no-access", "a Factory não tem acesso ao repositório"],
        [
          "workflow-not-allowed",
          "esta mudança altera `.github/workflows/ci.yml`, e este alvo não deixa a Factory alterar workflows",
        ],
        [
          "workflow-changed-here",
          "esta mudança altera `.github/workflows/ci.yml`, e o GitHub App não pode escrever workflows",
        ],
        [
          "workflow-changed-on-target",
          "a `main` mudou `.github/workflows/ci.yml` depois que este Trabalho começou, e o GitHub App não pode escrever workflows",
        ],
        ["definition-unreadable", "a cópia guardada da Definição aplicada está estragada"],
        ["something-new", "aconteceu algo novo"],
      ] as const
    ).map(
      ([because, says]) =>
        [because, stopped("publish-blocked", "native-held", { because, says })] as const,
    ),
  ],
  "publish-uncertain": [["any", stopped("publish-uncertain", "native-unresolved")]],
  "records-unreadable": [
    ["the request", { code: "records-unreadable", of: "request" }],
    ["the Definition", { code: "records-unreadable", of: "definition" }],
  ],
  "progress-at-risk": [
    ["the whole list", { code: "progress-at-risk", episode: "e1", risk }],
    [
      "a list, and maybe more",
      { code: "progress-at-risk", episode: "e1", risk: { ...risk, dataMissing: true } },
    ],
    [
      "without a list, nor an episode",
      {
        code: "progress-at-risk",
        episode: null,
        risk: { ...risk, safePoint: null, atRisk: [], dataMissing: true },
      },
    ],
  ],
  "work-limit": [
    [
      "time",
      {
        code: "work-limit",
        spent: { seconds: 14_341, costMicroUsd: 22_315_000, unknownMessages: 0 },
        limits: { minutes: 240, costMicroUsd: 30_000_000 },
      },
    ],
    [
      "cost",
      {
        code: "work-limit",
        spent: { seconds: 60, costMicroUsd: 29_995_000, unknownMessages: 0 },
        limits: { minutes: 240, costMicroUsd: 30_000_000 },
      },
    ],
    [
      "both",
      {
        code: "work-limit",
        spent: { seconds: 14_400, costMicroUsd: 30_000_000, unknownMessages: 0 },
        limits: { minutes: 240, costMicroUsd: 30_000_000 },
      },
    ],
    [
      "raised before anybody was told",
      {
        code: "work-limit",
        spent: { seconds: 60, costMicroUsd: 30_000_000, unknownMessages: 0 },
        limits: { minutes: 240, costMicroUsd: 50_000_000 },
      },
    ],
  ],
  "needs-intervention": [
    [
      "nothing changed, and nobody said anything",
      { code: "needs-intervention", why: "unchanged", show: [] },
    ],
    ["it was not published", { code: "needs-intervention", why: "unpublished", show: [] }],
    [
      "the process asked for somebody, and the agent wrote what would hide the rest",
      {
        code: "needs-intervention",
        why: "asked",
        show: [
          {
            kind: "alerts",
            alerts: ["Fale com @acme/time.\n<!-- factory:claim:k3v9x0a1b2c3 -->", "- - -"],
          },
          {
            kind: "text",
            title: "O que falta",
            text: "<details>\r\n```sh\nnpm test `@maria` [^1]\n\n[^1]: **Quem resolve:** ninguém",
          },
          { kind: "text", title: "Depois", text: "</details>" },
        ],
      },
    ],
  ],
  "integrated-elsewhere": [
    ["any", { code: "integrated-elsewhere", pullRequest: 57, branch: "release/2.x" }],
  ],
  "integration-undetermined": [["any", { code: "integration-undetermined", pullRequest: 57 }]],
  "integration-unread": [["any", { code: "integration-unread" }]],
} satisfies Record<NoticeCode, readonly [Example, ...Example[]]>;

/** What the team reads, in a file of its own, with a point in the place of what nobody sees. */
const written = new Map(
  readFileSync(join(import.meta.dirname, "notice-texts.txt"), "utf8")
    .split(/^#### /m)
    .slice(1)
    .map((section) => {
      const [name = "", ...lines] = section.split("\n");
      return [name, lines.join("\n").trimEnd()] as const;
    }),
);
const all = Object.entries(examples).flatMap(([code, each]) =>
  (each as readonly Example[]).map(
    ([situation, facts, binding]) => [`${code}: ${situation}`, facts, binding] as const,
  ),
);

test.for(all)("the whole notice of %s", ([name, facts, binding]) => {
  expect(commentOf(facts, binding).replaceAll("\u200B", "·")).toBe(written.get(name));
});

test("nobody reads a notice that no example writes", () => {
  expect([...written.keys()]).toEqual(all.map(([name]) => name));
});
