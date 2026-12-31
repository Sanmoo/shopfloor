import { rm } from "node:fs/promises";
import { join } from "node:path";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { scenarios } from "@factory/shared/scenarios";
import { assert, expect, type TestContext, vi } from "vitest";
import { factory } from "../doubles/github.ts";
import { branchesOf, commitTo, git, onArrival } from "../git.ts";
import { programOf, w1 } from "./engineering.ts";
import { branch, working } from "./working.ts";

const ref = `refs/heads/${branch}`;
const asked = {
  unit: w1,
  run: "r1",
  position: "1",
  title: "Aceitar cartão",
  body: "O checkout aceita cartão.",
  show: [],
};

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
  const publishActivity = () => module().publishActivity;
  return {
    ...place,
    path,
    pushes,
    comeBack: () => {},
    /** How long goes by at each look, while GitHub is out: before, the next reading would come at once. */
    silence: 0,
    /** By the name that they have in the scenario. */
    commits: {} as Record<string, string>,
    /** Another attempt, which begins the first look of the work loop. */
    publish: async () => {
      const version = place.versionsOf(w1).at(-1)!;
      attempt += 1;
      await publishActivity().request({ ...asked, attempt, request: attempt, version });
    },
    answer: () => publishActivity().state({ ...asked, attempt }),
    /** The pull request is there, or somebody has to do something. */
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

async function startAgain(world: World) {
  await world.fallen();
  await rm(join(world.path, "hooks", "reference-transaction"), { force: true });
  (await world.restart()).start();
  await until(async () => {
    await world.clock.advance(10_000);
    assert(world.isOver());
  });
}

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
  "que o alvo deixa a Factory alterar workflows": ({ definitionContent }) => {
    const { targets } = sampleDefinition();
    const version = `acme/factory-definition@${"2".repeat(40)}` as const;
    const shop = { ...targets["shop"]!, changesWorkflows: true };
    definitionContent.keep(sampleDefinition({ version, targets: { ...targets, shop } }));
    definitionContent.apply(version);
  },
  "que o GitHub vai abrir o PR, e sair do ar antes de responder": (world) => {
    world.provider.trouble({ kind: "late", ms: 16_000 }, { bucket: "core", times: 1 });
    const { repositories } = world.state;
    const [shop] = repositories;
    const add = shop!.pullRequests.push.bind(shop!.pullRequests);
    shop!.pullRequests.push = (...created) => {
      world.state.repositories = [];
      return add(...created);
    };
    world.silence = 1000;
    world.comeBack = () => void (world.state.repositories = repositories);
  },
  "que uma pessoa pôs outro commit na branch de W1": async ({ path, commits }) => {
    commits["person"] = await commitTo(path, ref, "p1");
  },

  "o processo publica": ({ publish }) => publish(),
  "o Controlador parte de novo": startAgain,
  "o GitHub volta, e o Controlador parte de novo": async (world) => {
    world.comeBack();
    await startAgain(world);
  },
  "uma pessoa envia {code} à branch de W1, e o time manda tentar de novo": async (world, name) => {
    const { accept, path, folderOf, commits, publish } = world;
    await accept();
    await git(path, ["fetch", "--quiet", folderOf(777), `${commits[name]}:${ref}`]);
    await publish();
    await until(() => assert(world.isOver()));
  },

  "ninguém sabe se o envio chegou": async ({ answer, clock, silence }) => {
    await until(async () => {
      await clock.advance(silence);
      expect(await answer()).toMatchObject({ kind: "uncertain" });
    });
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
      expect(logged.splice(0)).toMatchObject([
        { code: expect.stringMatching(/^(push|pull-request)-uncertain$/) as string, branch },
      ]);
    await expectSound();
  },
  "há um PR só de W1, em rascunho, com o texto do agente e a referência ao Ticket": async (
    world,
  ) => {
    const { state, database, nativeAnswers, module, commits } = world;
    expect([...state.repositories[0]!.pullRequests]).toMatchObject([
      {
        head: branch,
        base: "main",
        isDraft: true,
        author: factory,
        title: "Aceitar cartão",
        body: expect.stringMatching(
          new RegExp(
            `^<!-- factory:pull-request:[a-z0-9]{12} ${w1} -->\n\nRefs #42\n\n_Daqui em diante, quem escreve é o agente[.] A Factory não conferiu o que ele diz[.]_\n\nO checkout aceita cartão[.]$`,
          ),
        ) as string,
      },
    ]);
    const pullRequest = { number: 1, url: "https://github.com/acme/shop/pull/1" };
    const answer = await world.answer();
    expect(answer).toMatchObject({ kind: "done", branch, tip: commits["c1"], pullRequest });
    // Each answer that changed, once, from the oldest to the newest.
    await until(() => {
      expect(database.read.one("SELECT is_owing FROM publications")).toEqual({ is_owing: 0 });
    });
    const numbers = nativeAnswers.noted.map((each) => each.answer.number);
    expect(numbers).toEqual([...new Set(numbers)].toSorted((one, other) => one - other));
    expect(nativeAnswers.noted.at(-1)!.answer).toEqual(answer);
    const known = await module().changeSituation.read({ unit: w1 });
    expect(known).toMatchObject({ publishedVersion: 1, pullRequest, effects: [] });
  },
  "a branch de W1 está como a pessoa deixou, sem nenhum envio": async (world) => {
    expect(branchesOf(world.path)[branch]).toBe(world.commits["person"]);
    expect(world.pushes()).toBe(0);
    await world.expectSound();
  },
});
