import { mkdir, mkdtempDisposable } from "node:fs/promises";
import { join } from "node:path";
import type { Clock } from "@factory/shared/clock";
import type { Outcome, runGit } from "@factory/shared/command";
import { showInstant } from "@factory/shared/display-time";
import type { GitHub, NotDone } from "@factory/shared/github";
import type { DefinitionSource, NotRead, Search } from "../application/ports.ts";
import type { ListedFile } from "../domain/files.ts";

type Output = { readonly kind: "output"; readonly output: Uint8Array };
type Git = {
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env?: Record<string, string>;
  readonly input?: string;
};
type Entry = { readonly object: string; readonly file: ListedFile };

const mebibyte = 1024 * 1024;
const gitSeconds = 60;
/** The 20 MiB that a Definition may have, and what `git` writes around each file. */
const largestOutput = 32 * mebibyte;
const parts = ["factory.yaml", "agents", "processes", "prompts", "skills", "environments"];
const kinds: Readonly<Record<string, ListedFile["kind"]>> = {
  "100755": "executable",
  "120000": "link",
  "160000": "submodule",
};

/** A name that is not UTF-8 gets `\uFFFD`, and whoever judges the list refuses it. */
const textIn = (output: Uint8Array) => new TextDecoder().decode(output);

function notRead(message: string, fix: string): NotRead {
  const nowhere = { path: null, file: null, line: null, column: null, affected: [] };
  return {
    kind: "not-read",
    problem: { severity: "inconclusive", code: "not-read", message, fix, ...nowhere },
  };
}

function noAccess(answer: NotDone): NotRead {
  if (answer.reason !== "limited")
    return notRead(
      answer.detail,
      "Corrija o que a mensagem aponta, se for o caso, e tente de novo.",
    );
  const until = showInstant(answer.retryAt, "UTC");
  return notRead(`O GitHub limitou as chamadas até ${until}.`, "Tente de novo depois dessa hora.");
}

/** The first error is the cause. After it, `git` writes advice, as "and the repository exists.". */
function causeIn(stderr: string): string | undefined {
  const lines = stderr.trim().split("\n");
  return lines.find((line) => line.startsWith("fatal: ")) ?? lines.at(-1);
}

function noOutput(source: string, outcome: Outcome): NotRead {
  const failed = (why: string) =>
    notRead(
      `O \`git\` não leu \`${source}\`: ${why}`,
      "Confira o commit, a branch e o acesso da Factory ao repositório.",
    );
  // Nobody aborts it: only the deadline ends it early.
  if (outcome.kind === "timed-out" || outcome.kind === "aborted")
    return notRead(`O \`git\` não terminou em ${gitSeconds} segundos.`, "Tente de novo.");
  switch (outcome.kind) {
    case "exited":
      return failed(causeIn(outcome.stderr) || `ele saiu com o código ${outcome.code}.`);
    case "killed":
      return failed(`o sinal ${outcome.signal} o encerrou.`);
    case "output-too-large":
      return failed(`a resposta passou de ${largestOutput / mebibyte} MiB.`);
    case "not-started":
      return failed(outcome.reason);
  }
}

/** What `ls-tree -z --long` writes: `100644 blob <object>      12<tab>agents/builder.yaml<nul>`. */
const entriesIn = (output: Uint8Array): Entry[] =>
  [...textIn(output).matchAll(/(\d+) \w+ (\w+) +(\S+)\t([^\0]+)\0/g)].map(
    ([, mode, object, size, path]) => ({
      object: object!,
      // A submodule has `-` as its size.
      file: { path: path!, kind: kinds[mode!] ?? "file", size: Number(size) || 0 },
    }),
  );

/** What `cat-file --batch` writes: for each object, `<object> blob <size>`, a line break, the bytes and another line break. */
function contentsIn(output: Uint8Array, entries: readonly Entry[]): Map<string, Uint8Array> {
  let end = 0;
  return new Map(
    entries.map(({ object, file: { path, size } }) => {
      const start = end + `${object} blob ${size}\n`.length;
      end = start + size + 1;
      return [path, output.subarray(start, start + size)];
    }),
  );
}

/** `incoming`: where each commit has a repository of its own, while it is read. */
export function createSource(deps: {
  github: Pick<GitHub, "git" | "permissions">;
  clock: Pick<Clock, "elapsed">;
  incoming: string;
  runGit: typeof runGit;
}): DefinitionSource {
  const { github, clock, incoming } = deps;

  async function run({ source, startedAt }: Search, git: Git): Promise<Output | NotRead> {
    const secondsLeft = gitSeconds - (clock.elapsed() - startedAt) / 1000;
    const outcome = await deps.runGit({
      env: {},
      ...git,
      timeoutSeconds: Math.max(0, secondsLeft),
      maxOutputBytes: largestOutput,
    });
    if (outcome.kind !== "exited" || outcome.code !== 0) return noOutput(source, outcome);
    return { kind: "output", output: outcome.stdout };
  }

  /** `git <args> <address> <wanted>`. The token lives only in the environment of this command. */
  async function runRemote(search: Search, git: Git, wanted: string): Promise<Output | NotRead> {
    const { source } = search;
    const runAt = (address: string, env: Record<string, string>) =>
      run(search, { ...git, args: [...git.args, address, wanted], env });
    if (source.startsWith("/")) return await runAt(source, {});

    // It gets a new token, which already has the permission that the team has just given.
    const allowed = await github.permissions();
    if (allowed.kind === "not-done") return noAccess(allowed);
    const access = await github.git();
    if (access.kind === "not-done") return noAccess(access);
    return await runAt(`https://github.com/${source}.git`, access.env);
  }

  return {
    async tip({ branch, ...search }) {
      const wanted = `refs/heads/${branch}`;
      // In another folder, `git` could find a repository around it, and follow its configuration.
      const listed = await runRemote(search, { args: ["ls-remote"], cwd: "/" }, wanted);
      if (listed.kind === "not-read") return listed;
      // `git` compares only the end of the name: `a/refs/heads/main` comes too, before `main`.
      const refs = textIn(listed.output).split("\n");
      const [commit] = refs.map((ref) => ref.split("\t")).find(([, name]) => name === wanted) ?? [];
      if (commit !== undefined) return { kind: "read", commit };
      return notRead(
        `A branch \`${branch}\` não existe em \`${search.source}\`, ou a Factory não a alcança.`,
        "Confira `definition.branch`, no `config.yaml`.",
      );
    },

    async withCommit({ commit, ...search }, work) {
      await mkdir(incoming, { recursive: true, mode: 0o700 });
      await using folder = await mkdtempDisposable(join(incoming, "commit-"));
      const cwd = folder.path;

      const created = await run(search, { args: ["init", "--quiet", "--bare"], cwd });
      if (created.kind === "not-read") return created;
      const fetch = ["fetch", "--depth=1", "--no-tags", "--no-write-fetch-head"];
      const fetched = await runRemote(search, { args: fetch, cwd }, commit);
      if (fetched.kind === "not-read") return fetched;
      const type = await run(search, { args: ["cat-file", "-t", commit], cwd });
      if (type.kind === "not-read") return type;
      if (textIn(type.output).trim() !== "commit")
        return notRead(`\`${commit}\` não é um commit.`, "Use o commit, e não a tag.");

      const list = ["ls-tree", "-r", "-z", "--long", commit, "--", ...parts];
      const listed = await run(search, { args: list, cwd });
      if (listed.kind === "not-read") return listed;
      const entries = entriesIn(listed.output);
      return await work({
        files: entries.map(({ file }) => file),
        async read() {
          const input = entries.map(({ object }) => `${object}\n`).join("");
          const contents = await run(search, { args: ["cat-file", "--batch"], cwd, input });
          if (contents.kind === "not-read") return contents;
          return { kind: "read", files: contentsIn(contents.output, entries) };
        },
      });
    },
  };
}
