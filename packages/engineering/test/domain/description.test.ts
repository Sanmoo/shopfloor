import { expect, test } from "vitest";
import { descriptionOf, titleOf } from "../../src/domain/description.ts";

const unit = "9f3a1c2e-1";
const reference = "Closes acme/app#42";
const top = `<!-- factory:pull-request:k3v9x2m7q1ab ${unit} -->

Closes acme/app#42

_Daqui em diante, quem escreve é o agente. A Factory não conferiu o que ele diz._

`;
const describe = (body: string) => descriptionOf(unit, "k3v9x2m7q1ab", body, reference);
/** Where something that nobody sees is. */
const shown = (text: string) => text.replaceAll("\u200B", "·");

test("the whole description, and what the agent wrote is as it wrote it", () => {
  const body = [
    "Aceita cartão no checkout, como pede #42. Veja também acme/api#7.",
    "",
    "- [x] `npm test` passa",
    "",
    "```ts",
    "pay({ fix: true });",
    "```",
    "",
    "<details><summary>Saída</summary>",
    "",
    "ana@example.com escreveu o teste.",
    "",
    "</details>",
  ].join("\n");
  expect(describe(body)).toBe(`${top}${body}`);
  expect(titleOf("Aceitar cartão, #42")).toBe("Aceitar cartão, #42");
});

test.for([
  ["Obrigado, @ana e @acme/time.", "Obrigado, @·ana e @·acme/time."],
  ["_@ana_ (@bia) \\@caio", "_@·ana_ (@·bia) \\@·caio"],
  ["&#64;ana &#x40;bia &commat;caio", "&#64;·ana &#x40;·bia &commat;·caio"],
  // In doubt whether it is code, it is not.
  ["<b>`@ana`</b>", "<b>`@·ana`</b>"],
  ["| `a | @ana` |", "| `a | @·ana` |"],
  ["| a |\n|---|\n```\n@ana\n```", "| a |\n|---|\n```\n@·ana\n```"],
  ["\\`@ana`", "\\`@·ana`"],
  ["``@ana`", "``@·ana`"],
  ["$`@ana`$", "$`@·ana`$"],
  ["`a\n@ana` `@bia`", "`a\n@·ana` `@·bia`"],
  ["<div>\n```\n@ana\n```\n</div>", "<div>\n```\n@·ana\n```\n</div>"],
  ["<!--\n\n-->`@ana`\n\n`@bia`", "<!--\n\n-->`@·ana`\n\n`@·bia`"],
  ["- ```\n  @ana\n\n@bia", "- ```\n  @·ana\n\n@·bia"],
  ["```\na\n```\n@ana", "```\na\n```\n@·ana"],
  ["  ```\na\n\n```\n@ana", "  ```\na\n\n```\n@·ana"],
  ["<!--\n\n```\n-->\n@ana", "<!--\n\n```\n-->\n@·ana"],
  ["```\na\n```\u00A0\n```\n@ana", "```\na\n```\u00A0\n```\n@·ana"],
  ["```\u2028`\n@ana", "```\u2028`\n@·ana"],
  ["`a\r\r@ana`", "`a\n\n@·ana`"],
  ["Fixes #12", "F·ixes #12"],
  ["closes: #12, resolved acme/api#3", "c·loses: #12, r·esolved acme/api#3"],
  ["_Close_ **#12**", "_C·lose_ **#12**"],
  [
    "Fixed [o defeito](https://github.com/acme/app/issues/12)",
    "F·ixed [o defeito](https://github.com/acme/app/issues/12)",
  ],
  ["Closes https://github.com/acme/app/pull/12", "C·loses https://github.com/acme/app/pull/12"],
  [
    `Fixes https://github.com/${"o".repeat(39)}/${"r".repeat(100)}/issues/12`,
    `F·ixes https://github.com/${"o".repeat(39)}/${"r".repeat(100)}/issues/12`,
  ],
  ["fix GH-12", "f·ix GH-12"],
  ["a\u202Eb\u2066c", "abc"],
  ["Resolve &#35;12", "R·esolve &#35;12"],
  ["Resolves &num;12", "R·esolves &num;12"],
  ["Prefixes #12, encloses #12", "Prefixes #12, encloses #12"],
  ["It fixes the total.", "It fixes the total."],
])("it calls nobody, and closes no issue: %s", ([written, expected]) => {
  expect(shown(describe(written!))).toBe(`${top}${expected}`);
  expect(shown(titleOf(written!))).toBe(expected);
});

test.for([
  "Rode `npm i @types/node`, com ``@ana``.",
  "```sh\nnpm i @types/node\n\n@ana\n```",
  "Antes:\n~~~ts\n@Injectable()\n~~~\n\n<b>a</b>\n\n`@Injectable()`",
])("a command inside code is as it was written: %j", (written) => {
  expect(describe(written)).toBe(`${top}${written}`);
});

test("what the agent leaves open does not take the reference to the ticket", () => {
  for (const written of ["```js\na", "<!-- a", "<details>\n<pre>\na", "<?php"])
    expect(describe(written)).toBe(`${top}${written}`);
});

test("a title never passes what GitHub takes because of the Factory", () => {
  const most = "é".repeat(253);
  expect(titleOf(`@${most}ab`)).toBe(`@\u200B${most}a`);
  // It does not leave half of a character.
  expect(titleOf(`@${most}🙂`)).toBe(`@\u200B${most}\uFFFD`);
});
