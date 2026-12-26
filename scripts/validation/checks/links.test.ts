import assert from "node:assert/strict";
import { test } from "node:test";
import { exampleRepository } from "../example-repository.ts";
import { fakeClock } from "../fake-clock.ts";
import { validate } from "../validate.ts";
import { links } from "./links.ts";

async function broken(files: Readonly<Record<string, string>>): Promise<readonly string[]> {
  const example = exampleRepository(files);
  const options = { mode: "ci", base: "origin/main", root: example.root } as const;
  const { failures } = await validate({ ...options, checks: [links], clock: fakeClock() });
  return failures.map(({ where, reason }) => `${where}: ${reason}`);
}

await test("a link to a file that does not exist fails, with the file and the line", async () => {
  const text = "# Title\n\nSee [one](installation.md) and [none](nada.md).\n";
  assert.deepEqual(
    await broken({
      "docs/guides/a.md": text,
      "README.md": "[none](docs/guides/nada.md)\n",
      "src/cli/GLOSSARY.md": "\n![image](../a.png)\n",
    }),
    [
      "README.md:1: o link aponta para docs/guides/nada.md, que não existe",
      "docs/guides/a.md:3: o link aponta para docs/guides/nada.md, que não existe",
      "src/cli/GLOSSARY.md:2: o link aponta para src/a.png, que não existe",
    ],
  );
});

await test("every form of a relative link counts", async () => {
  const text = `[anchor](none-1.md#part) [title](none-2.md "Title") [space](<none 3.md>)
[parentheses](none(4).md) [encoded](none%205.md) [root](/none-6.md)
A \` alone.

[reference][r] and [\`code\`](none-7.md)

[r]: ../none-8.md?plain=1
`;
  assert.deepEqual(
    (await broken({ "docs/a.md": text })).map((line) => /para (.*), que/.exec(line)?.[1]),
    [
      "docs/none-1.md",
      "docs/none-2.md",
      "docs/none 3.md",
      "docs/none(4).md",
      "docs/none 5.md",
      "none-6.md",
      "docs/none-7.md",
      "none-8.md",
    ],
  );
});

await test("a link that leaves the repository, or whose address nobody can read, fails", async () => {
  assert.deepEqual(
    await broken({
      "README.md": "\n[out](../README.md) [in](docs/../README.md) [root](.) [folder](/)\n",
      "docs/a.md": "\n\n[loose](100%.md) [out](../../shopfloor/README.md)\n",
    }),
    [
      "README.md:2: o link aponta para ../README.md, que não existe",
      "docs/a.md:3: o link aponta para 100%.md, com um % solto",
      "docs/a.md:3: o link aponta para ../shopfloor/README.md, que não existe",
    ],
  );
});

await test("what exists, what is not relative and what is code pass", async () => {
  const text = `[file](guides/installation.md#part) [folder](guides/) [root](/src) [itself](#part)
[site](https://example.invalid/none.md) [mail](mailto:a@example.invalid)
[encoded](guides/com%20espa%C3%A7o.md) \`[code](none.md)\` \`\`[a\`b](none.md)\`\`

\`\`\`\`markdown
[code](none.md)
\`\`\`
[code](none.md)
\`\`\`\`

- item

  ~~~
  [code](none.md)
  ~~~

[^1]: note.md
`;
  assert.deepEqual(await broken({ "docs/a.md": text, "docs/guides/com espaço.md": "" }), []);
});

await test("a file that Git ignores does not exist, and planted code does not count", async () => {
  const text = "[none](none.md)\n";
  assert.deepEqual(
    await broken({
      "a.md": "[ignored](node_modules/jscpd/README.md)\n",
      "scripts/validation/example/a.md": text,
      "test/architecture/violations/a.md": text,
    }),
    ["a.md:1: o link aponta para node_modules/jscpd/README.md, que não existe"],
  );
});
