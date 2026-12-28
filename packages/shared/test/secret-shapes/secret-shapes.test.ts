import { expect, test } from "vitest";
import { containsSecret, maskSecrets, resemblesSecret } from "../../src/secret-shapes/index.ts";

const x = (length: number) => "x".repeat(length);

// Written in parts: the push protection refuses a whole one.
test.each([
  ["gh" + "p_", x(36), x(35)],
  ["gh" + "o_", x(36), x(35)],
  ["gh" + "u_", x(36), x(35)],
  ["gh" + "s_", x(36), x(35)],
  ["gh" + "r_", x(36), x(35)],
  ["github" + "_pat_", x(50), x(49)],
  ["AK" + "IA", "X".repeat(16), "X".repeat(15)],
  ["AS" + "IA", "X".repeat(16), "X".repeat(15)],
  ["-----BEGIN ", "RSA PRIVATE" + " KEY-----", "PUBLIC KEY-----"],
  ["xo" + "xb-", x(10), x(9)],
  ["sk" + "-ant-", x(20), x(19)],
  ["sk" + "-", x(40), x(39)],
  ["AI" + "za", x(35), x(34)],
  ["gl" + "pat-", x(20), x(19)],
  ["np" + "m_", x(36), x(35)],
  ["AT" + "ATT", x(20), x(19)],
  ["oc" + "_sk_", x(20), x(19)],
])("%s: a whole credential, and the almost equal one", (beginning, rest, almost) => {
  expect(containsSecret(`a ${beginning}${rest}`)).toBe(true);
  expect(resemblesSecret(`a ${beginning}${rest}`)).toBe(true);
  expect(maskSecrets(`a ${beginning}${rest}`)).toBe("a [secret]");
  expect(containsSecret(`a ${beginning}${almost}`)).toBe(false);
});

test("the token of a GitHub App, which carries a JWT, is one credential", () => {
  const token = "gh" + `s_123456_eyJ${x(30)}.eyJ${x(200)}-_.${x(80)}_-${x(4)}`;

  expect(containsSecret(`a ${token} b`)).toBe(true);
  expect(maskSecrets(`a ${token} b`)).toBe("a [secret] b");
  for (const length of [20, 100, 300]) {
    expect(maskSecrets(`a ${token.slice(0, length)} b`)).toBe("a [secret] b");
  }
});

test.each(["sk" + "-ant-", "sk" + "-", "AT" + "ATT", "oc" + "_sk_"])(
  "%s in the middle of a word is not a whole credential",
  (beginning) => {
    expect(containsSecret(`a${beginning}${x(40)}`)).toBe(false);
  },
);

test.each([
  "gh" + "p_",
  "gh" + "o_",
  "gh" + "u_",
  "gh" + "s_",
  "gh" + "r_",
  "github" + "_pat_",
  "sk" + "-",
  "AT" + "ATT",
  "oc" + "_sk_",
])("%s: only the beginning resembles a credential", (beginning) => {
  expect(containsSecret(beginning)).toBe(false);
  expect(resemblesSecret(beginning)).toBe(true);
  // What is left of a cut credential goes too.
  expect(maskSecrets(`a ${beginning}xx b`)).toBe("a [secret] b");
});

test.each(["sk" + "-ant-", "sk" + "-", "AT" + "ATT", "oc" + "_sk_"])(
  "%s right after an escape, as in a JSON inside a text",
  (beginning) => {
    for (const escape of ["\\n", "\\t", "\\x1b", "\\u001b"]) {
      expect(containsSecret(`a${escape}${beginning}${x(40)}`)).toBe(true);
      expect(maskSecrets(`a${escape}${beginning}${x(40)}`)).toBe(`a${escape}[secret]`);
    }
  },
);

test("task-list is not a credential", () => {
  expect(containsSecret("task-list")).toBe(false);
  expect(resemblesSecret("task-list")).toBe(false);
  expect(maskSecrets("task-list")).toBe("task-list");
});

test("a private key block is masked whole, also when its end was cut", () => {
  const cut = "-----BEGIN PRIVATE" + " KEY-----\nMIIE\nabcd\n";

  expect(maskSecrets(`a ${cut}-----END PRIVATE KEY----- b`)).toBe("a [secret] b");
  expect(maskSecrets(`a ${cut}`)).toBe("a [secret]");
});
