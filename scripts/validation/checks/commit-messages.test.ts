import assert from "node:assert/strict";
import { test } from "node:test";
import { temporaryRepository } from "../temporary-repository.ts";
import { wrongMessages } from "./commit-messages.ts";

const reason =
  "a primeira linha da mensagem tem a forma `tipo(escopo opcional): assunto`, com até 120 caracteres";

type Repository = ReturnType<typeof temporaryRepository>;

function refused({ root }: Repository): readonly string[] {
  return wrongMessages(root, "origin/main").map((failure) => {
    assert.equal(failure.reason, reason);
    // Without the hash of the commit.
    return failure.where.replace(/^commit [0-9a-f]+: /, "");
  });
}

/** `docs: ` and what is left to fill the line. */
const withLength = (length: number) => `docs: ${"é".repeat(length - 6)}`;

await test("each commit of the change has the form, and the base does not count", () => {
  const repository = temporaryRepository();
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
  for (const message of [...good, ...bad]) repository.commit(message);
  assert.deepEqual(
    refused(repository).toSorted(),
    bad.map((message) => message.trimEnd()).toSorted(),
  );
});

await test("a merge does not count, and what it brings does", () => {
  const repository = temporaryRepository();
  repository.git("switch", "--quiet", "--create", "other");
  repository.commit("mudança");
  repository.git("switch", "--quiet", "main");
  repository.git("merge", "--quiet", "--no-ff", "--no-gpg-sign", "--message", "Merge", "other");
  assert.deepEqual(refused(repository), ["mudança"]);
});
