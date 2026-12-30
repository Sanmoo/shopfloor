import { describe, expect, test } from "vitest";
import type { GrantItem } from "../../src/api/access-grants.ts";
import { isAllowed, isReference, register } from "../../src/domain/grant.ts";

const owner = { type: "work", unit: "W1" } as const;
const model: GrantItem = {
  name: "model",
  purpose: "model",
  reference: "login",
  destination: "anthropic",
};
const docs: GrantItem = {
  name: "docs",
  purpose: "mcp",
  reference: "docs-key",
  destination: "search",
};
const paths = { model: "/credentials/login", docs: "/credentials/docs-key" };

test.each<[target: string, restrictions: string[][], isAllowed: boolean]>([
  ["anthropic", [], true],
  ["anthropic", [["openai", "anthropic"]], true],
  ["anthropic", [["openai"]], false],
  ["anthropic", [[]], false],
  // Two lists, with only one destination in both.
  ["anthropic", [["anthropic", "openai"], ["anthropic"]], true],
  ["openai", [["anthropic", "openai"], ["anthropic"]], false],
  // Two lists, with none in both.
  ["anthropic", [["anthropic"], ["openai"]], false],
  ["openai", [["anthropic"], ["openai"]], false],
  ["mcp:search", [["mcp:search"]], true],
  ["mcp:search", [["search"]], false],
  ["search", [["mcp:search"]], false],
])("a destination: %s, with %j: %s", (target, restrictions, expected) => {
  expect(isAllowed(target, restrictions)).toBe(expected);
});

test.each([
  ["login", true],
  ["_a-B.9", true],
  ["-key", true],
  ["a".repeat(64), true],
  ["a".repeat(65), false],
  ["", false],
  [".", false],
  ["..", false],
  [".hidden", false],
  ["../login", false],
  ["login/auth.json", false],
  ["/etc/passwd", false],
  ["login\n", false],
  ["log in", false],
])("a reference: %j: %s", (reference, expected) => {
  expect(isReference(reference)).toBe(expected);
});

describe("the refusals", () => {
  const written = "../somebody-pasted-the-key-here";
  test.each<
    [
      name: string,
      item: GrantItem,
      facts: { restrictions?: string[][]; reserved?: string[]; paths?: Record<string, string> },
      cause: string,
      text: string,
    ]
  >([
    [
      "malformed",
      { ...model, reference: written },
      {},
      "malformed",
      "A credencial de `anthropic` não é o nome de um arquivo de `credentials/`.",
    ],
    [
      "malformed",
      { ...docs, reference: written },
      {},
      "malformed",
      "A credencial de `mcp:search` não é o nome de um arquivo de `credentials/`.",
    ],
    [
      "a model without a credential",
      { ...model, reference: null },
      {},
      "malformed",
      "A credencial de `anthropic` não é o nome de um arquivo de `credentials/`.",
    ],
    [
      "reserved",
      model,
      { reserved: ["login"] },
      "reserved",
      "`login` é uma credencial da própria Factory e não pode ir a um agente.",
    ],
    [
      "reserved",
      docs,
      { reserved: ["docs-key"] },
      "reserved",
      "`docs-key` é uma credencial da própria Factory e não pode ir a um agente.",
    ],
    [
      "forbidden",
      model,
      { restrictions: [["openai"]] },
      "destination-forbidden",
      "O alvo não permite enviar dados a `anthropic`.",
    ],
    [
      "forbidden",
      docs,
      { restrictions: [["search"]] },
      "destination-forbidden",
      "O alvo não permite enviar dados a `mcp:search`.",
    ],
    [
      "a forbidden server without a credential",
      { ...docs, reference: null },
      { restrictions: [["search"]], paths: {} },
      "destination-forbidden",
      "O alvo não permite enviar dados a `mcp:search`.",
    ],
    [
      "not there",
      model,
      { paths: {} },
      "not-provisioned",
      "`credentials/login` falta ou não é privado.",
    ],
    [
      "not there",
      docs,
      { paths: {} },
      "not-provisioned",
      "`credentials/docs-key` falta ou não é privado.",
    ],
    // With two causes, the first in the order of the checks.
    [
      "reserved and forbidden",
      model,
      { reserved: ["login"], restrictions: [[]], paths: {} },
      "reserved",
      "`login` é uma credencial da própria Factory e não pode ir a um agente.",
    ],
    [
      "forbidden and not there",
      model,
      { restrictions: [[]], paths: {} },
      "destination-forbidden",
      "O alvo não permite enviar dados a `anthropic`.",
    ],
  ])("$0 ($1.purpose)", (_name, item, { restrictions = [], ...facts }, cause, text) => {
    const request = { owner, items: [item], restrictions };
    expect(register(request, { reserved: [], paths, ...facts })).toEqual({
      answer: {
        // Another profile may have its login there.
        kind: item.purpose === "model" && cause === "not-provisioned" ? "next-profile" : "impeded",
        refusals: [{ name: item.name, cause, text }],
      },
    });
  });

  test.each<[name: string, restrictions: string[][], found: string[], kind: string]>([
    ["both of models, and not there", [], [], "next-profile"],
    ["one of them is of a server", [], ["other"], "impeded"],
    ["one of them has another cause", [["anthropic", "mcp:search"]], ["docs"], "impeded"],
  ])("two refusals, all listed: %s", (_name, restrictions, found, kind) => {
    const other = { ...model, name: "other", destination: "openai", reference: "openai-login" };
    const items = kind === "next-profile" ? [model, other] : [model, docs, other];
    const known = Object.fromEntries(found.map((name) => [name, `/credentials/${name}`]));
    const { grant, answer } = register(
      { owner, items, restrictions },
      { reserved: [], paths: known },
    );
    expect(grant).toBeUndefined();
    expect(answer).toMatchObject({ kind, refusals: [{ name: "model" }, {}] });
  });
});
