import { readdir } from "node:fs/promises";
import type { Outcome, runGit } from "@factory/shared/command";
import { controlledClock } from "@factory/shared/controlled-clock";
import type { GitHub, NotDone } from "@factory/shared/github";
import { expect, test, type TestContext, vi } from "vitest";
import { createSource } from "../../src/adapters/source.ts";
import { checkFiles } from "../../src/domain/files.ts";
import { temporaryFolder } from "../folder.ts";

const commit = "c".repeat(40);
const object = "b".repeat(40);
const wrote = (text: string | Uint8Array): Outcome => ({
  kind: "exited",
  code: 0,
  stdout: Buffer.from(text),
  stderr: "",
});
const failed = (stderr: string): Outcome => ({
  kind: "exited",
  code: 128,
  stdout: Buffer.alloc(0),
  stderr,
});

/** A reader of `acme/definition`, with a file `factory.yaml` in every commit. */
async function readerFor(t: TestContext) {
  const incoming = await temporaryFolder(t);
  const clock = controlledClock("2026-12-26T10:00:00Z");
  /** What each program of `git` answers, by its arguments. */
  const answers: Record<string, Outcome> = {
    "ls-remote": wrote(`${commit}\trefs/heads/main\n`),
    init: wrote(""),
    fetch: wrote(""),
    "cat-file -t": wrote("commit\n"),
    "ls-tree": wrote(`100644 blob ${object}       3\tfactory.yaml\0`),
    "cat-file --batch": wrote(`${object} blob 3\na: \n`),
  };
  const run = vi.fn<typeof runGit>(async ({ args }) => {
    const name = args[0] === "cat-file" ? args.slice(0, 2).join(" ") : args[0];
    return answers[name!]!;
  });
  const github = {
    permissions: vi.fn<GitHub["permissions"]>(async () => ({ kind: "known", permissions: {} })),
    git: vi.fn<GitHub["git"]>(async () => ({ kind: "ready", env: {} })),
  };
  const source = createSource({ github, clock, incoming, runGit: run });
  const search = { source: "acme/definition", startedAt: 0 };
  return {
    clock,
    answers,
    run,
    github,
    incoming,
    tip: () => source.tip({ ...search, branch: "main" }),
    withCommit: <T>(work: Parameters<typeof source.withCommit<T>>[1]) =>
      source.withCommit({ ...search, commit }, work),
  };
}

const problem = (message: string) => ({
  kind: "not-read",
  problem: { code: "not-read", severity: "inconclusive", path: null, message },
});

const ends: { end: string; outcome: Outcome; message: string }[] = [
  {
    end: "an error, with advice after it",
    outcome: failed(
      "remote: x\nfatal: '/x' does not appear to be a git repository\nfatal: Could not read.\n\nand the repository exists.\n",
    ),
    message:
      "O `git` não leu `acme/definition`: fatal: '/x' does not appear to be a git repository",
  },
  {
    end: "an error of another program",
    outcome: failed("warning\nerror: broken\n"),
    message: "O `git` não leu `acme/definition`: error: broken",
  },
  {
    end: "an error without a text",
    outcome: failed(""),
    message: "O `git` não leu `acme/definition`: ele saiu com o código 128.",
  },
  {
    end: "a signal",
    outcome: { kind: "killed", signal: "SIGKILL" },
    message: "O `git` não leu `acme/definition`: o sinal SIGKILL o encerrou.",
  },
  {
    end: "an answer too large",
    outcome: { kind: "output-too-large" },
    message: "O `git` não leu `acme/definition`: a resposta passou de 32 MiB.",
  },
  {
    end: "no start",
    outcome: { kind: "not-started", reason: "git: ENOENT" },
    message: "O `git` não leu `acme/definition`: git: ENOENT",
  },
  {
    end: "the deadline",
    outcome: { kind: "timed-out" },
    message: "O `git` não terminou em 60 segundos.",
  },
];
test.for(ends)("a `git` that ends with $end read nothing", async ({ outcome, message }, t) => {
  const { answers, tip } = await readerFor(t);
  answers["ls-remote"] = outcome;

  expect(await tip()).toMatchObject(problem(message));
});

test("whatever command fails, nothing more is read, and the repository is deleted", async (t) => {
  const { answers, run, incoming, withCommit } = await readerFor(t);
  const steps = ["init", "fetch", "cat-file -t", "ls-tree", "cat-file --batch"];
  for (const [index, step] of steps.entries()) {
    const right = answers[step]!;
    answers[step] = failed("fatal: broken");
    run.mockClear();

    expect(await withCommit(({ read }) => read())).toMatchObject(
      problem("O `git` não leu `acme/definition`: fatal: broken"),
    );
    expect(run).toHaveBeenCalledTimes(index + 1);
    expect(await readdir(incoming)).toEqual([]);
    answers[step] = right;
  }
});

test("the repository is deleted also when who reads it throws", async (t) => {
  const { incoming, withCommit } = await readerFor(t);
  const work = withCommit(async () => {
    expect(await readdir(incoming)).toHaveLength(1);
    throw new Error("broken");
  });

  await expect(work).rejects.toThrow("broken");
  expect(await readdir(incoming)).toEqual([]);
});

test("a branch that only ends with the name was not read", async (t) => {
  const { answers, tip } = await readerFor(t);
  answers["ls-remote"] = wrote(`${commit}\trefs/heads/a/refs/heads/main\n`);

  expect(await tip()).toMatchObject(
    problem("A branch `main` não existe em `acme/definition`, ou a Factory não a alcança."),
  );
});

test("the commands of an act share 60 seconds", async (t) => {
  const { clock, run, tip } = await readerFor(t);
  await clock.advance(45_000);
  await tip();
  await clock.advance(45_000);
  await tip();

  expect(run.mock.calls.map(([{ timeoutSeconds }]) => timeoutSeconds)).toEqual([15, 0]);
});

const refusals: { answer: NotDone; message: string; fix: string }[] = [
  {
    answer: { kind: "not-done", reason: "limited", retryAt: "2026-12-26T10:25:00.000Z" },
    message: "O GitHub limitou as chamadas até 2026-12-26 10:25 UTC.",
    fix: "Tente de novo depois dessa hora.",
  },
  {
    answer: { kind: "not-done", reason: "no-account", detail: "Instale o App." },
    message: "Instale o App.",
    fix: "Corrija o que a mensagem aponta, se for o caso, e tente de novo.",
  },
  {
    answer: {
      kind: "not-done",
      reason: "token-unavailable",
      detail: "O GitHub não emitiu o token de acesso: a conexão caiu. A Factory tenta de novo.",
    },
    message: "O GitHub não emitiu o token de acesso: a conexão caiu.",
    fix: "Corrija o que a mensagem aponta, se for o caso, e tente de novo.",
  },
];
test.for(refusals)(
  "GitHub without access, $answer.reason: `git` does not run",
  async ({ answer, message, fix }, t) => {
    const { github, run, tip } = await readerFor(t);
    github.git.mockResolvedValueOnce(answer);
    expect(await tip()).toMatchObject({ problem: { message, fix } });
    github.permissions.mockResolvedValueOnce(answer);
    expect(await tip()).toMatchObject({ problem: { message, fix } });

    expect(run).not.toHaveBeenCalled();
  },
);

test("a name that is not UTF-8 is refused by the list", async (t) => {
  const { answers, withCommit } = await readerFor(t);
  const [before, after] = [`100644 blob ${object}       3\tprompts/`, ".md\0"];
  answers["ls-tree"] = wrote(
    Buffer.concat([Buffer.from(before), Buffer.of(0xff), Buffer.from(after)]),
  );
  const listed = await withCommit(async ({ files }) => checkFiles(files));

  expect(listed).toMatchObject([{ code: "unexpected-file", file: "prompts/�.md" }]);
});
