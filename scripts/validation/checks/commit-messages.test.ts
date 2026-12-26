import assert from "node:assert/strict";
import { test } from "node:test";
import { exampleRepository } from "../example-repository.ts";
import { fakeClock } from "../fake-clock.ts";
import { formatReport } from "../report.ts";
import { validate } from "../validate.ts";
import { commitMessages } from "./commit-messages.ts";

const reason =
  "a primeira linha da mensagem tem a forma `tipo(escopo opcional): assunto`, com até 120 caracteres";

type Example = ReturnType<typeof exampleRepository>;

async function refused({ root }: Example, base = "origin/main"): Promise<readonly string[]> {
  const options = { mode: "ci", base, root } as const;
  const { failures } = await validate({ ...options, checks: [commitMessages], clock: fakeClock() });
  return failures.map((failure) => {
    assert.equal(failure.reason, reason);
    // Without the hash of the commit.
    return failure.where.replace(/^commit [0-9a-f]+: /, "");
  });
}

const commit = (example: Example, message: string) =>
  example.git("commit", "--quiet", "--no-gpg-sign", "--allow-empty", "--message", message);

/** `docs: ` and what is left to fill the line. */
const withLength = (length: number) => `docs: ${"é".repeat(length - 6)}`;

await test("each commit of the change has the form, and the base does not count", async () => {
  const example = exampleRepository();
  const good = [
    "feat(steering): admite o ticket",
    "fix!: muda o formato",
    "refactor(steering)!: muda o formato",
    "revert: desfaz\n\nO corpo é livre: Feat: x",
    withLength(120),
  ];
  const bad = [
    "Feat: x",
    "mudança",
    "feature: x",
    "feat:x",
    "feat: ",
    "feat(): x",
    withLength(121),
  ];
  for (const message of [...good, ...bad]) commit(example, message);
  assert.deepEqual(
    (await refused(example)).toSorted(),
    bad.map((message) => message.trimEnd()).toSorted(),
  );
});

await test("a merge does not count, and what it brings does", async () => {
  const example = exampleRepository();
  example.git("switch", "--quiet", "--create", "other");
  commit(example, "mudança");
  example.git("switch", "--quiet", "main");
  example.git("merge", "--quiet", "--no-ff", "--no-gpg-sign", "--message", "Merge", "other");
  assert.deepEqual(await refused(example), ["mudança"]);
});

await test("without a known base, nobody knows what the commits of the change are", async () => {
  const example = exampleRepository();
  commit(example, "mudança");
  assert.deepEqual(await refused(example, "absent"), []);
  const options = { mode: "ci", base: "absent", root: example.root } as const;
  const validation = await validate({ ...options, checks: [], clock: fakeClock() });
  assert.match(
    formatReport(validation),
    /^- as mensagens de commit não foram conferidas: a base não existe neste repositório$/m,
  );
});
