import { expect, test } from "vitest";
import { declarationInvalid } from "../../src/domain/fact.ts";

test("the text of a refusal is one line, and does not grow with what the target has", () => {
  const hostile = `a\`\n‮<!-- $& ${"x".repeat(300)}`;
  expect(declarationInvalid([{ path: hostile, text: `\`${hostile}\` não serve.` }]).text).toBe(
    `a Declaração de ambiente é inválida: \`a  <!-- $& ${"x".repeat(189)}\` não serve.`,
  );

  const many = Array.from({ length: 12 }, (_, index) => ({ path: "", text: `${index}.` }));
  expect(declarationInvalid(many).text).toBe(
    "a Declaração de ambiente é inválida: 0. 1. 2. 3. 4. 5. 6. 7. 8. 9. E mais 2.",
  );
});
