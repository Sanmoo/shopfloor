import { rm } from "node:fs/promises";
import { join } from "node:path";
import { scenarios } from "@factory/shared/scenarios";
import { assert, expect, type TestContext, vi } from "vitest";
import { branchesOf, commitTo, git, onArrival } from "../git.ts";
import { programOf, w1 } from "./engineering.ts";
import { branch, working } from "./working.ts";

const ref = `refs/heads/${branch}`;
const asked = { unit: w1, run: "r1", position: "1", title: "T", body: "B", show: [] };

/** The work loop runs `git` for real. */
const until = (check: () => void | Promise<void>) =>
  vi.waitFor(check, { timeout: 9_000, interval: 5 });

async function begin(t: TestContext) {
  const place = await working(t);
  const { state, provider, run, module, workAuthorization, database, logged } = place;
  workAuthorization.units.set(w1, { run: "r1", answer: { kind: "yes" } });
  const path = await provider.repository(state.repositories[0]!.name);
  const pushes = () => run.mock.calls.filter(([command]) => programOf(command) === "push").length;
  let attempt = 0;
  let isFalling = false;
  const publishActivity = () => module().unfinishedPublishActivity;
  return {
    ...place,
    path,
    pushes,
    /** By the name that they have in the scenario. */
    commits: {} as Record<string, string>,
    /** Another attempt, which begins the first look of the work loop. */
    publish: async () => {
      const version = place.versionsOf(w1).at(-1)!;
      attempt += 1;
      await publishActivity().request({ ...asked, attempt, request: attempt, version });
    },
    answer: () => publishActivity().state({ ...asked, attempt }),
    /** The branch is confirmed, or somebody has to do something. */
    isOver: () => database.read.one("SELECT is_open FROM publications")!["is_open"] === 0,
    /** The process falls when it records that the branch is confirmed. */
    fallAtTheEnd: () => {
      isFalling = true;
      database.transaction((db) =>
        db.run(
          `CREATE TRIGGER fall BEFORE UPDATE ON publications
           WHEN new.document ->> '$.branch.confirmedAt' IS NOT NULL
           BEGIN SELECT RAISE(ABORT, 'the process fell'); END`,
        ),
      );
    },
    fallen: async () => {
      if (!isFalling) return;
      await until(() => assert(logged.length > 0));
      expect(logged.splice(0)).toMatchObject([{ code: "operation-failed", operation: "advance" }]);
      database.transaction((db) => db.run("DROP TRIGGER fall"));
    },
    /** Until the next sending: GitHub answers this to it, with these lines. The words of `git` for the same are others. */
    refuse: async (reason: string, lines: readonly string[] = [], before = "") => {
      const line = `ng ${ref} ${reason}`;
      const length = (line.length + 4).toString(16).padStart(4, "0");
      await git(path, ["config", "receive.procReceiveRefs", "refs/heads"]);
      await onArrival(
        path,
        "proc-receive",
        `${before}
         ${lines.map((each) => `echo ${quoted(each)} >&2`).join("\n")}
         printf '000dversion=10000'
         printf '%s' ${quoted(length + line)} 0000
         cat > /dev/null`,
      );
    },
    accept: async () => {
      await git(path, ["config", "--unset-all", "receive.procReceiveRefs"]);
      await rm(join(path, "hooks", "proc-receive"));
    },
  };
}
/** In a script. */
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
type World = Awaited<ReturnType<typeof begin>>;

async function accepted({ commits, inside, inspect }: World, name: string, file = "code.txt") {
  commits[name] = await inside(
    `mkdir -p "$(dirname ${file})"; echo ${name} > ${file}; git add ${file}; git commit --quiet -m ${name}; git rev-parse HEAD`,
  );
  expect(await inspect(1)).toMatchObject({ kind: "acceptable", version: commits[name] });
}

const stopped = (world: World) =>
  until(async () => {
    const { kind } = await world.answer();
    assert(kind === "refused" || kind === "held", kind);
  });

scenarios(import.meta.filename, begin, {
  "que um agente trabalha no Trabalho W1, a partir da `main` de {code}": ({ state }, name) => {
    assert(state.repositories[0]!.name === name);
  },
  "que a Factory aceitou o commit {code}": (world, name) => accepted(world, name),
  "que a Factory aceitou o commit {code}, que altera {code}": (world, name, file) =>
    accepted(world, name, file),
  "que a `main` mudou depois que W1 começou": async ({ path }) => {
    await commitTo(path, "refs/heads/main", "a2");
  },
  "que o GitHub vai receber o próximo envio, e a resposta vai se perder": async ({ path }) => {
    // The one that serves it dies after it wrote the branch.
    const script = '[ "$1" != committed ] || kill -9 "$PPID"';
    await onArrival(path, "reference-transaction", script);
  },
  "que o Controlador vai cair depois do envio, antes de registrar que ele chegou": (world) =>
    world.fallAtTheEnd(),
  "que o GitHub vai recusar o próximo envio, por causa de {code}": async ({ refuse }, file) => {
    await refuse(
      `refusing to allow a GitHub App to create or update workflow \`${file}\` without \`workflows\` permission`,
    );
  },
  "que o GitHub vai recusar o próximo envio, com esta mensagem:": async ({ refuse }, rows) => {
    const lines = rows.map(([line]) => line!);
    await refuse("push declined due to repository rule violations", lines);
  },
  "que uma pessoa vai criar a branch {code} durante o próximo envio": async (
    { refuse, start },
    name,
  ) => {
    const other = `refs/heads/${name}`;
    await refuse(
      `cannot lock ref '${ref}': '${other}' exists; cannot create '${ref}'`,
      [],
      `env -u GIT_QUARANTINE_PATH git update-ref ${other} ${start}`,
    );
  },
  "que uma pessoa pôs outro commit na branch de W1": async ({ path, commits }) => {
    commits["person"] = await commitTo(path, ref, "p1");
  },

  "o processo publica": ({ publish }) => publish(),
  "o Controlador parte de novo, e a branch é confirmada": async (world) => {
    await world.fallen();
    await rm(join(world.path, "hooks", "reference-transaction"), { force: true });
    (await world.restart()).start();
    await until(async () => {
      await world.clock.advance(10_000);
      assert(world.isOver());
    });
  },
  "uma pessoa envia {code} à branch de W1, e o time manda tentar de novo": async (world, name) => {
    const { accept, path, folderOf, commits, publish } = world;
    await accept();
    await git(path, ["fetch", "--quiet", folderOf(777), `${commits[name]}:${ref}`]);
    await publish();
    await until(() => assert(world.isOver()));
  },

  "ninguém sabe se o envio chegou": async ({ answer }) => {
    await until(async () => expect(await answer()).toMatchObject({ kind: "uncertain" }));
  },
  "a publicação para, e o motivo é:": async (world, rows) => {
    await stopped(world);
    expect(await world.answer()).toMatchObject({ fact: { text: rows[0]![0] } });
  },
  "o time lê a mensagem do GitHub:": async ({ answer }, rows) => {
    const message = rows.map(([line]) => line).join("\n");
    expect(await answer()).toMatchObject({ details: { kind: "message", message } });
  },
  "o time lê o nome da referência, {code}": async ({ answer }, reference) => {
    expect(await answer()).toMatchObject({ details: { kind: "reference", reference } });
  },
  "a branch de W1 não existe no GitHub": async ({ path, expectSound }) => {
    expect(branchesOf(path)).not.toHaveProperty(branch);
    await expectSound();
  },
  "a branch de W1 está em {code}, com um envio só": async (world, name) => {
    const { path, commits, pushes, expectSound, logged } = world;
    expect(branchesOf(path)[branch]).toBe(commits[name]);
    expect(pushes()).toBe(1);
    // Nobody but the log says that the answer was lost.
    if (logged.length > 0)
      expect(logged.splice(0)).toMatchObject([{ code: "push-uncertain", branch }]);
    await expectSound();
  },
  "a branch de W1 está como a pessoa deixou, sem nenhum envio": async (world) => {
    expect(branchesOf(world.path)[branch]).toBe(world.commits["person"]);
    expect(world.pushes()).toBe(0);
    await world.expectSound();
  },
});
