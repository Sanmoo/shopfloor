import { expect, test } from "vitest";
import { type Block, blockText } from "../../src/domain/texts/block.ts";

const state = { text: "parado, espera uma pessoa", since: "2026-12-26T10:00:31.000Z" };
const block = (notices: Block["notices"] = []): string =>
  blockText({ ticket: "acme/app#42", cycle: 1, state, notices });
const head = `**Trabalho w1** do Ticket acme/app#42 (pedido R1)

**Estado:** parado, espera uma pessoa (desde 2026-12-26 10:00 UTC)`;
const line = (number: number, act: string) => `factory ticket 'acme/app#42' a${number} ${act}`;
const notice = {
  number: 3,
  url: "https://github.com/acme/app/issues/42#issuecomment-7",
  title: "A atividade `build` falhou 3 vezes",
  who: "ticket",
  acts: [line(3, "resume")],
} as const;

test("without a notice, it says what the Work is at, and since when", () => {
  expect(block()).toBe(head);
});

test("each notice has its comment, who solves it and its commands", () => {
  const all = [
    notice,
    {
      ...notice,
      number: 4,
      url: null,
      who: "installation",
      acts: [line(4, "resume"), line(4, "discard")],
    },
    { ...notice, number: null, title: "O processo não tem como continuar", acts: [] },
    { ...notice, number: null, url: null, who: "repository", acts: [] },
  ] as const;
  expect(block(all)).toBe(`${head}

- [a3](https://github.com/acme/app/issues/42#issuecomment-7): A atividade \`build\` falhou 3 vezes. Quem resolve: quem cuida deste Ticket.
  \`factory ticket 'acme/app#42' a3 resume\`
- a4: A atividade \`build\` falhou 3 vezes. Quem resolve: quem administra a Instalação da Factory.
  \`factory ticket 'acme/app#42' a4 resume\`
  \`factory ticket 'acme/app#42' a4 discard\`
- [Aviso](https://github.com/acme/app/issues/42#issuecomment-7): O processo não tem como continuar. Quem resolve: quem cuida deste Ticket.
- Aviso: A atividade \`build\` falhou 3 vezes. Quem resolve: quem cuida do repositório no GitHub.`);
});

test("only five of them, and how many there are", () => {
  const six = Array.from({ length: 7 }, (_, index) => ({ ...notice, number: index + 1 }));
  const text = block(six);
  expect(text).toContain("[a5](");
  expect(text).not.toContain("[a6](");
  expect(text.endsWith("\n- e mais 2; veja na CLI")).toBe(true);
});

const bytes = (text: string) => new TextEncoder().encode(text).length;
test("of more than 4,000 bytes, and not characters, the commands leave, from the last one to the first", () => {
  const two = (padding: string) => [
    { ...notice, title: `O modelo \`${padding}\` não respondeu`, acts: [line(3, "resume")] },
    { ...notice, number: 4, acts: [line(4, "resume"), line(4, "discard")] },
  ];
  // One, two, three and four bytes.
  const wide = "aé—👩";
  const left = 4000 - bytes(block(two(wide)));
  const whole = block(two(wide + "x".repeat(left)));
  expect([bytes(whole), whole.includes("comandos no Aviso")]).toEqual([4000, false]);

  const over = block(two(wide + "x".repeat(left + 1)));
  expect(bytes(over)).toBeLessThanOrEqual(4000);
  expect(over).toContain(line(3, "resume"));
  expect(over).toContain(line(4, "resume"));
  expect(over).not.toContain(line(4, "discard"));
  expect(over.match(/\(comandos no Aviso\)/g)).toHaveLength(1);

  const none = block(two(wide + "x".repeat(left + 80)));
  expect(none).not.toContain("factory ticket");
  expect(none.match(/\(comandos no Aviso\)/g)).toHaveLength(2);
  // Whatever a name has, Engineering takes it.
  expect(block(two("x".repeat(4000)))).toBe(head);
  expect(block([{ ...notice, title: "`<!-- factory:x`" }])).not.toContain("<!-- factory:");
});
