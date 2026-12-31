import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { declarationDigest, problemsOf } from "../../src/domain/declaration.ts";

const file = (path: string, content = "", executable = false) => ({
  path,
  content: new TextEncoder().encode(content),
  executable,
});
const dockerfile = file("Dockerfile", "FROM debian:13\n");
const many = (count: number) => Array.from({ length: count }, (_, n) => file(`file-${n}`));

test("what serves", () => {
  expect(problemsOf([dockerfile])).toEqual([]);
  expect(
    problemsOf([dockerfile, file("azAZ09._+@-/...", "", true), file(".factory-sandbox2")]),
  ).toEqual([]);
  expect(problemsOf([dockerfile, ...many(63)])).toEqual([]);
  expect(
    problemsOf([file("Dockerfile", "x".repeat(200_000)), file("a", "x".repeat(62_144))]),
  ).toEqual([]);
});

// Among them, the neighbours of the accepted characters.
const neighbours = ["/", ":", "?", "[", "`", "{", "*", ",", "^", "~", " ", "\n", "é", "\\"];
test.for([
  ...neighbours.map((character) => `a${character}`),
  "",
  ".",
  "..",
  "/a",
  "a//b",
  "a/./b",
  "a/../b",
])("the name %j", (path) => {
  const text = `\`${path}\` tem um nome que a Factory não aceita. Use letras sem acento, números e \`. _ + @ -\`.`;
  expect(problemsOf([dockerfile, file(path)])).toEqual([{ path, code: "bad-path", text }]);
});

test.for([".factory-sandbox", ".factory-sandbox/program"])("the reserved name %s", (path) => {
  const text = `\`${path}\` usa \`.factory-sandbox/\`, que é da Factory.`;
  expect(problemsOf([dockerfile, file(path)])).toEqual([{ path, code: "reserved-name", text }]);
});

test("what is not a regular file", () => {
  const link = { path: "Dockerfile", content: null, executable: false };
  expect(problemsOf([link])).toEqual([
    {
      path: "Dockerfile",
      code: "not-a-file",
      text: "`Dockerfile` não é um arquivo comum: link e submódulo não são aceitos.",
    },
  ]);
});

test("every problem at once", () => {
  const link = { path: ".factory-sandbox/a b", content: null, executable: false };
  const problems = problemsOf([link, file("docker/Dockerfile", "x".repeat(262_145)), ...many(63)]);
  expect(problems.map(({ path, code }) => [path, code])).toEqual([
    [link.path, "not-a-file"],
    [link.path, "bad-path"],
    [link.path, "reserved-name"],
    ["Dockerfile", "no-dockerfile"],
    ["", "too-many-files"],
    ["", "too-large"],
  ]);
  expect(problems.slice(3).map(({ text }) => text)).toEqual([
    "Falta o `Dockerfile` na raiz da Declaração.",
    "A Declaração tem 65 arquivos, e o limite é 64.",
    "A Declaração tem 262145 bytes, e o limite é 262144.",
  ]);
});

test("the digest, in any order", () => {
  const files = [dockerfile, file("setup/run.sh", "#!/bin/sh\n", true), file("a.txt", "a\n")];
  const sha256 = (content: string | Uint8Array) =>
    createHash("sha256").update(content).digest("hex");
  const digest = "1eb77577e28279bf2f1d58c51226e906115240d247e88f6f68f6531511578520";
  expect(declarationDigest(files, sha256)).toBe(digest);
  expect(declarationDigest(files.toReversed(), sha256)).toBe(digest);
});
