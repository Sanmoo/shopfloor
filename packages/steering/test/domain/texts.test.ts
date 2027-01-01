import { expect, test } from "vitest";
import { type Effect, bodyOf, type Intention, newEffect } from "../../src/domain/ticket/effect.ts";
import type { Cancellation } from "../../src/domain/texts/cancellation.ts";
import { listed, quoted, thirdParty } from "../../src/domain/texts/parts.ts";
import { assembled } from "../../src/domain/texts/publication.ts";

const id = "k3v9x0a1b2c3";
const unit = "0f9b6c1e-6f0e-4f0b-9d5e-2a1c3b4d5e6f";
const effectOf = (intention: Intention): Effect =>
  newEffect(id, intention, { now: "2026-12-26T10:00:00.000Z", readFrom: null });

type Example = readonly [situation: string, Intention, body: string | null];
const canceled = {
  type: "cancellation",
  cycle: 1,
  unit,
  cause: { code: "canceled-by-operator" },
  label: "go",
  nextLabel: "go",
  isTicketClosed: false,
  pullRequest: null,
  code: "none",
  isAtRisk: false,
  superseded: [],
} as const;
const pullRequest = { number: 57, branch: "factory/41-0f9b6c1e", isOpen: true, merge: null };
const bodyOfCanceled = (text: string) =>
  `<!-- factory:cancellation:${id} w1 ${unit} -->\n**Trabalho w1 cancelado**\n\n${text}`;
const withPullRequest =
  "- O PR #57 e a branch `factory/41-0f9b6c1e` ficam no GitHub. A Factory não cuida mais deles. Se o PR for integrado, o Ticket conta como entregue.";

const causes = {
  "canceled-by-operator": [
    [
      "nothing was kept",
      canceled,
      bodyOfCanceled(`O cancelamento foi pedido na Instalação da Factory.

- Nenhum código foi guardado.
- Para recomeçar: ponha a label \`go\` de novo.`),
    ],
    [
      "code was kept, eleven notices were open, and the ticket is closed",
      {
        ...canceled,
        isTicketClosed: true,
        code: "whole",
        superseded: Array.from({ length: 11 }, (_, index) => `a${index + 1}`),
      },
      bodyOfCanceled(`O cancelamento foi pedido na Instalação da Factory.

- O código feito até aqui está guardado na Instalação. Quem a administra pode exportá-lo.
- Estes Avisos não valem mais: a1, a2, a3, a4, a5, a6, a7, a8, a9, a10 e mais 1; veja na CLI.
- Para recomeçar: reabra o Ticket e ponha a label \`go\` de novo.`),
    ],
  ],
  "label-removed": [
    [
      "nobody knows where the pull request was merged",
      {
        ...canceled,
        cause: { code: "label-removed" },
        pullRequest: { ...pullRequest, isOpen: false, merge: { into: null, target: "main" } },
        code: "whole",
      },
      bodyOfCanceled(`A label \`go\` foi retirada.

- O PR #57 foi integrado, e a Factory não conseguiu confirmar em que branch.
- Para uma demanda nova, abra outro Ticket.`),
    ],
    [
      "the last thing that an agent did could not be saved",
      { ...canceled, cause: { code: "label-removed" }, code: "part", isAtRisk: true },
      bodyOfCanceled(`A label \`go\` foi retirada.

- Parte do código feito está guardada na Instalação. Quem a administra pode exportá-la.
- A Factory não conseguiu guardar o último trabalho do agente. Ele ainda está na Instalação, e quem a administra decide o que fazer com ele.
- Para recomeçar: ponha a label \`go\` de novo.`),
    ],
    [
      "the pull request is open, and the label has another name now",
      { ...canceled, cause: { code: "label-removed" }, nextLabel: "do it", pullRequest },
      bodyOfCanceled(`A label \`go\` foi retirada.

${withPullRequest}
- Para recomeçar: feche o PR #57 e ponha a label \`do it\` de novo.`),
    ],
    [
      "the source left the Definition",
      { ...canceled, cause: { code: "label-removed" }, nextLabel: null, superseded: ["a1", "a2"] },
      bodyOfCanceled(`A label \`go\` foi retirada.

- Nenhum código foi guardado.
- Estes Avisos não valem mais: a1, a2.`),
    ],
  ],
  "ticket-closed": [
    [
      "the pull request is open",
      { ...canceled, cause: { code: "ticket-closed" }, isTicketClosed: true, pullRequest },
      bodyOfCanceled(`O Ticket foi fechado.

${withPullRequest}
- Para recomeçar: reabra o Ticket, feche o PR #57 e ponha a label \`go\` de novo.`),
    ],
    [
      "the pull request is closed",
      {
        ...canceled,
        cause: { code: "ticket-closed" },
        isTicketClosed: true,
        pullRequest: { ...pullRequest, isOpen: false },
      },
      bodyOfCanceled(`O Ticket foi fechado.

${withPullRequest}
- Para recomeçar: reabra o Ticket e ponha a label \`go\` de novo.`),
    ],
    [
      "the pull request was merged into another branch, and somebody opened the ticket again",
      {
        ...canceled,
        cause: { code: "ticket-closed" },
        pullRequest: {
          ...pullRequest,
          isOpen: false,
          merge: { into: "release/2.x", target: "main" },
        },
      },
      bodyOfCanceled(`O Ticket foi fechado.

- O PR #57 foi integrado em \`release/2.x\`, e não em \`main\`. Não conta como entrega.
- Para recomeçar: ponha a label \`go\` de novo.`),
    ],
  ],
  "has-sub-issues": [
    [
      "nothing was kept",
      { ...canceled, cause: { code: "has-sub-issues" } },
      bodyOfCanceled(`O Ticket ganhou sub-issues.

- Nenhum código foi guardado.
- Ponha a label \`go\` em cada sub-issue.`),
    ],
  ],
  "delivered-elsewhere": [
    [
      "the pull request of the first Work was merged",
      {
        ...canceled,
        cause: {
          code: "delivered-elsewhere",
          cycle: 1,
          pullRequestUrl: "https://github.com/acme/app/pull/57",
        },
        cycle: 2,
      },
      bodyOfCanceled(`O PR https://github.com/acme/app/pull/57, do Trabalho w1, foi integrado, e o Ticket conta como entregue.

- Nenhum código foi guardado.
- Para uma demanda nova, abra outro Ticket.`)
        .replace(` w1 ${unit}`, ` w2 ${unit}`)
        .replace("**Trabalho w1", "**Trabalho w2"),
    ],
    [
      "its own pull request is open",
      {
        ...canceled,
        cause: {
          code: "delivered-elsewhere",
          cycle: 1,
          pullRequestUrl: "https://github.com/acme/app/pull/57",
        },
        cycle: 2,
        pullRequest: { ...pullRequest, number: 63 },
      },
      `<!-- factory:cancellation:${id} w2 ${unit} -->
**Trabalho w2 cancelado**

O PR https://github.com/acme/app/pull/57, do Trabalho w1, foi integrado, e o Ticket conta como entregue.

- O PR #63 e a branch \`factory/41-0f9b6c1e\` ficam no GitHub. A Factory não cuida mais deles.
- Para uma demanda nova, abra outro Ticket.`,
    ],
  ],
} satisfies Record<Cancellation["cause"]["code"], readonly [Example, ...Example[]]>;

const claim = {
  type: "claim",
  cycle: 1,
  unit,
  readAt: "2026-12-24T10:00:31.000Z",
  label: "go",
} as const;
const types = {
  claim: [
    [
      "any",
      claim,
      `<!-- factory:claim:${id} w1 ${unit} -->
**Trabalho w1**

A Factory assumiu este Ticket.

- O pedido foi lido em 2026-12-24 10:00 UTC. O que for escrito ou editado depois disso não entra.
- Para mudar o pedido: retire a label \`go\`, espere o comentário de cancelamento, corrija o Ticket e ponha a label de novo.
- Para cancelar: retire a label \`go\` ou feche o Ticket. O comentário de cancelamento sai depois que o agente para; se o GitHub não disser o que houve com o PR, pode levar meia hora.`,
    ],
  ],
  cancellation: [
    causes["canceled-by-operator"][0],
    causes["canceled-by-operator"][1],
    ...causes["label-removed"],
    ...causes["ticket-closed"],
    ...causes["has-sub-issues"],
    ...causes["delivered-elsewhere"],
  ],
  "admission-label": [["any", { type: "admission-label", label: "go" }, null]],
  close: [["any", { type: "close" }, null]],
} satisfies Record<Intention["type"], readonly [Example, ...Example[]]>;

test.for(
  Object.entries(types).flatMap(([type, examples]) =>
    examples.map(([situation, intention, body]) => [type, situation, intention, body] as const),
  ),
)("the whole text of %s: %s", ([, , intention, body]) => {
  expect(bodyOf(effectOf(intention))).toBe(body);
});

test("a name that comes from outside stays inside its code, in one line", () => {
  expect(quoted("a` **b** `c")).toBe("`a **b** c`");
  expect(quoted("one\r\n <!-- factory: -->")).toBe("`one <!-- factory: -->`");
  expect(quoted("👩".repeat(201))).toBe(`\`${"👩".repeat(200)}\``);
  const label = "go`\n\n@maria";
  const body = bodyOf(effectOf({ ...claim, label }))!;
  expect(body.split("\n").at(-1)).toMatch(
    /^- Para cancelar: retire a label `go @maria` ou feche o Ticket\. /,
  );
});

test("a list shows up to 10 items", () => {
  const items = Array.from({ length: 12 }, (_, index) => `a${index}`);
  expect(listed(items.slice(0, 10))).toBe("a0, a1, a2, a3, a4, a5, a6, a7, a8, a9");
  expect(listed(items)).toBe("a0, a1, a2, a3, a4, a5, a6, a7, a8, a9 e mais 2; veja na CLI");
});

test("the text of others only appears inside a fence that it cannot end", () => {
  const text = "````\n<!-- factory:claim:k3v9x0a1b2c3 -->\u001b[31m</details>\t@maria\r\n";
  expect(thirdParty(text)).toBe(
    "`````\n````\n<!-- factory:claim:k3v9x0a1b2c3 -->[31m</details>\t@maria\n\n`````",
  );
  expect(thirdParty("x".repeat(1500))).toBe(`\`\`\`\n${"x".repeat(1500)}\n\`\`\``);
  expect(thirdParty(`first${"é".repeat(1500)}`)).toBe(
    `\`\`\`\n${"é".repeat(1500)}\n\`\`\`\n(só o final; a íntegra está na CLI)`,
  );
});

const marker = { type: "notice", id, number: "a1", unit: null };
const note = (length: number) => `(cortado de ${length} caracteres; a íntegra está na CLI)`;

test("the texts of agents come last, after a line, and only they are cut", () => {
  const texts = [
    { title: "One", text: "é".repeat(4000) },
    { title: "Two", text: "b".repeat(4001) },
  ];
  expect(assembled(marker, "Own", texts)).toBe(
    `<!-- factory:notice:${id} a1 -->
Own

---

**One**

${"é".repeat(4000)}

**Two**

${"b".repeat(4000)}

${note(4001)}`,
  );
});

test("a whole comment has at most 15,000 characters, and what does not fit leaves its title", () => {
  const texts = ["One", "Two", "Three", "Four", "Five"].map((title) => ({
    title,
    text: "👩".repeat(5000),
  }));
  const body = assembled(marker, "Own", texts);
  expect(Array.from(body)).toHaveLength(15_000);
  expect(body.endsWith(`${note(5000)}\n\n**Five**`)).toBe(true);
});

const x = (count: number) => "x".repeat(count);
test.for<[string, text: string, shown: string]>([
  ["whole", "```ts\ncode", "```ts\ncode\n```"],
  ["cut", `Text\n\`\`\`ts\n${x(4000)}`, `Text\n\`\`\`ts\n${x(3985)}\n\`\`\`\n\n${note(4011)}`],
  [
    "in an item of a list",
    `- Item\n  ~~~~\n  \`\`\`\n  ~~~\n  ~~~~ no\n  code`,
    `- Item\n  ~~~~\n  \`\`\`\n  ~~~\n  ~~~~ no\n  code\n  ~~~~`,
  ],
  [
    "that begins where the text is cut",
    `${x(3995)}\n~~~~\n${x(10)}`,
    `${x(3995)}\n\n${note(4011)}`,
  ],
  ["longer than the text", "`".repeat(4000), `\n\n${note(4000)}`],
  ["that the text closes", "```\ncode\r\n````  \nText", "```\ncode\r\n````  \nText"],
  ["that a list closes", "- Item\n  ```\n  code\n  ```", "- Item\n  ```\n  code\n  ```"],
  [
    "that begins with an item of a list, before another one",
    "- ```\n  code\n  ```\n\n```\ncode\n```",
    "- ```\n  code\n  ```\n\n```\ncode\n```",
  ],
  ["that is only inside a line", "```code``` and\n    ```", "```code``` and\n    ```"],
])("a block of code %s does not take what comes after the text of an agent", ([, text, shown]) => {
  const texts = [
    { title: "One", text },
    { title: "Two", text: "Text" },
  ];
  const start = `<!-- factory:notice:${id} a1 -->\nOwn\n\n---\n\n**One**\n\n`;
  expect(assembled(marker, "Own", texts)).toBe(`${start}${shown}\n\n**Two**\n\nText`);
});
