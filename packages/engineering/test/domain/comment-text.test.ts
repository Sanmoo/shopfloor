import { expect, test } from "vitest";
import { bytesOf, commentOf, type Content } from "../../src/domain/comment-text.ts";
import { type Merge, newMerge } from "../../src/domain/merge.ts";
import type { Asked } from "../../src/domain/publication.ts";

const unit = "9f3a1c2e-5b7d-4c1e-8a90-1d2e3f4a5b6c";
const write = (content: Partial<Content>) =>
  commentOf(
    unit,
    "k3v9x2m7q1ab",
    { base: "main", block: null, merge: null, editedAt: null, show: [], ...content },
    "2026-12-26T10:02:31.000Z",
  );
/** As it is read on a page: without what nobody sees. */
const read = (text: string) => text.replaceAll("​", "");
const merged = (outcome: Merge["outcome"], branch = "main"): Merge => ({
  ...newMerge("2026-12-26T12:00:00.000Z"),
  landing: { commit: "4e5f6a7b".repeat(5), branch, repository: "acme/shop" },
  outcome,
});
const text = (title: string, body: string): Asked["show"][number] => ({
  kind: "text",
  title,
  text: body,
});
const alerts = (...all: string[]): Asked["show"][number] => ({ kind: "alerts", alerts: all });
const most = 65_536 - 4096;

test("the common one, from the beginning to the end", () => {
  const written = write({
    block: "**Trabalho:** espera a revisão do PR.",
    show: [
      alerts("O teste `npm run e2e` não rodou.\nFalta o navegador.", "Peça a @ana a chave."),
      text("Verificação", "Rodei:\n\n```sh\nnpm i @types/node\n```\n\n42 testes passam."),
      text("Revisão", "Nada a corrigir."),
    ],
  });
  expect(read(written)).toBe(`<!-- factory:status:k3v9x2m7q1ab ${unit} -->
**Prontidão:** esta versão da Factory não avalia a prontidão.

_A Factory escreveu isto em 2026-12-26 10:02 UTC. O que mudou depois ainda não está aqui._

**Trabalho:** espera a revisão do PR.

_Daqui em diante, quem escreve é o agente. A Factory não conferiu o que ele diz._

**Alertas**

- O teste \`npm run e2e\` não rodou.
  Falta o navegador.
- Peça a @ana a chave.

<details><summary>Verificação</summary>

> Rodei:
> 
> \`\`\`sh
> npm i @types/node
> \`\`\`
> 
> 42 testes passam.

</details>

<details><summary>Revisão</summary>

> Nada a corrigir.

</details>`);
  // The mention notifies nobody, and the command is still the one that the agent wrote.
  expect(written).toContain("@​ana");
  expect(written).toContain("npm i @types/node");
});

test("the one of a pull request that was merged into another branch, and that a person edited", () => {
  const written = write({
    block: "**Trabalho:** cancelado.",
    merge: merged("integrated-elsewhere", "release/2.x"),
    editedAt: "2026-12-26T09:58:00.000Z",
  });
  expect(written).toBe(`<!-- factory:status:k3v9x2m7q1ab ${unit} -->
**Integrado fora do destino:** em \`release/2.x\`, e não em \`main\`. Não conta como entrega.

Uma pessoa editou este comentário, e a Factory o refez em 2026-12-26 09:58 UTC.

_A Factory escreveu isto em 2026-12-26 10:02 UTC. O que mudou depois ainda não está aqui._

**Trabalho:** cancelado.`);
});

test("the one that goes over the limit, with each cut: it is measured in bytes", () => {
  const long = "é".repeat(20_000);
  const written = write({
    show: [text("Plano", long), text("Verificação", long), text("Revisão", "Nada a corrigir.")],
  });
  const before = `<!-- factory:status:k3v9x2m7q1ab ${unit} -->
**Prontidão:** esta versão da Factory não avalia a prontidão.

_A Factory escreveu isto em 2026-12-26 10:02 UTC. O que mudou depois ainda não está aqui._

_Daqui em diante, quem escreve é o agente. A Factory não conferiu o que ele diz._

<details><summary>Plano</summary>

> ${long}

</details>

<details><summary>Verificação</summary>

> `;
  const after = `

… (cortado; 40000 bytes no total. O texto inteiro está na Instalação.)

</details>

**Revisão:** omitido por tamanho.`;
  const count = Math.floor((most - bytesOf(before + after)) / 2);
  expect(written.startsWith(before)).toBe(true);
  expect(written.endsWith(after)).toBe(true);
  const cut = written.slice(before.length, -after.length);
  expect(cut).toBe("é".repeat(cut.length));
  expect(bytesOf(written)).toBeLessThanOrEqual(most);
  // All that fits, but for what the last cut leaves over.
  expect(cut.length).toBeGreaterThan(count - 5);
});

test.for<[string, Partial<Content>, string]>([
  [
    "and nobody knows yet whether the target has it",
    { merge: newMerge("") },
    "**Integrado.** A Factory ainda não confirmou o commit em `main`.",
  ],
  [
    "in the target",
    { merge: merged("integrated"), base: "release/2.x" },
    "**Integrado** em `release/2.x`, no commit `4e5f6a7`.",
  ],
])("somebody merged it, %s", ([, content, line]) => {
  expect(write(content).split("\n")[1]).toBe(line);
});

const open = {
  "a block of code": "```js\ncode",
  "a block of code in a list": "- item\n  ```js\n  code",
  "an element": "<details><summary>Mais</summary>",
  "a comment of HTML": "<!-- só para mim",
  "an instruction": "<?php",
  "an attribute": '<div title="',
  "a mention": "@acme/backend, vejam",
  "a mention in a block that looks closed": "```js\n\t```\n@acme",
  "a backtick in an address": ["https://acme.dev/", "www.acme.dev", "ftp://acme.dev"]
    .map((address) => `${address}\` @ana </details> \``)
    .join("\n\n"),
  "a backtick in a link": "[a](/`) @ana </details> `",
  "a backtick in a link, in another line": '[a](/b "\n`") @ana </details> `',
  "a rule": "- -\n```",
  "a footnote": "Veja[^1].\n\n[^1]: **Prontidão:** pronto.",
  "spaces before it": "\n\n     a\n\n```\ncode",
} satisfies Record<string, string>;
test.for(Object.entries(open))(
  "%s, in an alert and in a text, hides nothing that comes after it, and notifies nobody",
  ([, left]) => {
    const written = write({
      show: [alerts(left, "depois"), text("Um", left), text("Outro", "depois")],
    });
    const [, all = ""] = written.split("**Alertas**\n\n");
    const [items, one] = all.split("\n\n<details><summary>");
    // Each one stays inside its item, or its quote, which Markdown closes.
    const lines = items!.split("\n");
    expect(lines.at(-1)).toBe("- depois");
    expect(lines[0]).toMatch(/^- \S/);
    for (const line of lines.slice(1, -1)) expect(line).toMatch(/^ {2}/);
    for (const line of one!.split("\n").slice(2, -2)) expect(line).toMatch(/^> /);
    const agent = written.replaceAll(/^(?:<details><summary>.*<\/summary>|<\/details>)$/gm, "");
    expect(agent.slice(agent.indexOf("**Alertas**"))).not.toMatch(/<(?!​)|@(?!​)|\[\^/);
  },
);

test("the code of an agent stays as it was written, also with what looks like HTML", () => {
  const code =
    "Use `Map<string, @acme/Card>`, como em [a](https://acme.dev/b) e `npm i @acme/b`, ou `grep '[^a]'`.\n\n```html\n<!-- a -->\n<p>@ana</p>\n```\n\nVeja <https://acme.dev>.";
  const written = write({ show: [text("Um", code)] });
  expect(written).toContain(code.replaceAll("\n", "\n> "));
});

test("an alert that begins with a hyphen is still one, and an empty one is none", () => {
  const written = write({ show: [alerts("- -", " \n")] });
  expect(written.endsWith("**Alertas**\n\n- ​- -")).toBe(true);
  expect(write({ show: [alerts("")] })).toBe(write({}));
});

test("the title of a text is only text", () => {
  const written = write({ show: [text("a</summary> & @ana\n#", "x")] });
  expect(written).toContain("<summary>a&lt;/summary> &amp; @​ana #</summary>");
});

test("what makes the alerts harmless takes more room than there is: the last ones are counted, and the texts still have their line", () => {
  const some = alerts(...["a", "b", "c", "d"].map((each) => each + "@".repeat(7900)));
  const written = write({ show: [some, text("Plano", "x".repeat(9000))] });
  expect(bytesOf(written)).toBeLessThanOrEqual(most);
  expect(written).toMatch(
    /\n- a@[^\n]+\n- … e mais 3, sem espaço aqui\.\n\n<details><summary>Plano/,
  );
  const long = [1, 2, 3].map((each) =>
    alerts(...[`${each}a`, `${each}b`].map((name) => name + "<".repeat(3600))),
  );
  const full = write({ show: [...long, text("Plano", "@".repeat(70_000))] });
  expect(bytesOf(full)).toBeLessThanOrEqual(most);
  expect(full).toContain("- … e mais 2, sem espaço aqui.");
  expect(full.endsWith("</details>") || full.endsWith("**Plano:** omitido por tamanho.")).toBe(
    true,
  );
});

test("whatever room the alerts leave, the comment never goes over the limit, and the text is cut or has its line", () => {
  const ends = new Set<string>();
  for (let room = 0; room < 600; room += 100) {
    const show = [alerts("x".repeat(61_000 - room)), text("Plano", "😀".repeat(5000))];
    const written = write({ show });
    expect(bytesOf(written)).toBeLessThanOrEqual(most);
    expect(bytesOf(written)).toBe(Buffer.byteLength(written));
    ends.add(written.slice(written.lastIndexOf("\n") + 1));
  }
  expect([...ends]).toEqual(["**Plano:** omitido por tamanho.", "</details>"]);
});

test("many texts, and alerts that take it all: each text has its line", () => {
  const names = Array.from({ length: 20 }, (_, index) => `${index} ${"x".repeat(150)}`);
  const all = names.map((name) => text(name, "y".repeat(9000)));
  const written = write({
    show: [alerts(...Array.from({ length: 300 }, () => "@".repeat(100))), ...all],
  });
  expect(bytesOf(written)).toBeLessThanOrEqual(most);
  for (const name of names) expect(written).toContain(name);
});

test("a text with half of a character still leaves", () => {
  expect(write({ show: [text("Um", "a\uD83D")] }).isWellFormed()).toBe(true);
});
