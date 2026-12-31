import { scenarios } from "@factory/shared/scenarios";
import { assert, expect, type TestContext } from "vitest";
import { commitOnly, git } from "../git.ts";
import { engineeringFor, w1 } from "./engineering.ts";
import { sandboxesOf } from "./sandboxes.ts";

const activity = { unit: w1, run: "r1", position: "0", attempt: 1 };
const request = { ...activity, sandbox: "S1", mayModify: true };

async function begin(t: TestContext) {
  const place = await engineeringFor(t);
  const { inside, answered } = sandboxesOf(place);
  let delivery = 0;
  return {
    ...place,
    inside,
    answer: { kind: "nothing" } as object,
    prepare: () => answered(place.module().changeAroundActivity.prepare(request)),
    inspect: () => {
      const { changeAroundActivity } = place.module();
      return answered(changeAroundActivity.inspect({ ...request, delivery: (delivery += 1) }));
    },
  };
}
type World = Awaited<ReturnType<typeof begin>>;
const deliver = async (world: World) => {
  world.answer = await world.inspect();
};

scenarios(import.meta.filename, begin, {
  "que um agente trabalha no Trabalho W1, a partir da `main` de {code}": async (
    world,
    repository,
  ) => {
    const { path } = await world.publish(repository, 777);
    await commitOnly(path, "refs/heads/main", {
      "README.md": "shop\n",
      "src/pay.ts": "one\n",
      ".factory/Dockerfile": "FROM debian:13\n",
    });
    await world.register(w1);
    world.module().start();
    assert("commit" in (await world.bring(w1)));
    assert.equal((await world.prepare()).kind, "ready");
  },
  "que ele parou no meio de um rebase, com o HEAD solto": async ({ inside }) => {
    await inside(`for name in one two; do
        echo $name > $name.txt; git add $name.txt; git commit --quiet --message $name
      done
      GIT_SEQUENCE_EDITOR='sed -i s/^pick/edit/' git rebase --quiet --interactive HEAD~2 2> ../out
      test -d .git/rebase-merge`);
  },
  "que ele deixou um stash": async ({ inside }) => {
    await inside("echo later > README.md; git stash --quiet");
  },
  "que ele alterou {code} e pôs a alteração no índice": async ({ inside }, path) => {
    await inside(`echo staged > ${path}; git add ${path}`);
  },
  "que ele alterou {code} e não a pôs": async ({ inside }, path) => {
    await inside(`echo changed > ${path}`);
  },
  "que ele criou {code}, que nenhum `.gitignore` cobre": async ({ inside }, path) => {
    await inside(`echo new > ${path}`);
  },
  "que uma ferramenta criou a pasta {code}, com o próprio `.gitignore`": async (
    { inside },
    path,
  ) => {
    await inside(`mkdir ${path}; echo '*' > ${path}/.gitignore; echo x > ${path}/data`);
  },
  "que ele alterou {code} e mandou o `git` ignorar a alteração": async ({ inside }, path) => {
    await inside(`echo hidden > ${path}; git update-index --assume-unchanged ${path}`);
  },
  "que ele criou {code} e o pôs na lista de exclusão do repositório": async ({ inside }, path) => {
    await inside(`echo hidden > ${path}; mkdir -p .git/info; echo ${path} > .git/info/exclude`);
  },
  "que o `git status` dele diz que não falta nada": async ({ inside }) => {
    expect(await inside("git status --porcelain")).toBe("");
  },

  "ele entrega": deliver,
  "entrega de novo": deliver,
  "ele termina o rebase, commita tudo na branch e tira o stash": async ({ inside }) => {
    await inside(`git stash drop --quiet; git add --all; git commit --quiet --message more
      git rebase --continue > ../out 2>&1; git rebase --continue > ../out 2>&1`);
  },

  "a Factory devolve a entrega, e diz ao agente, em inglês:": ({ answer }, rows) => {
    expect(answer).toMatchObject({
      kind: "correctable",
      reasons: rows.map(([text]) => ({ text })),
    });
  },
  "W1 ainda não tem versão": ({ versionsOf }) => {
    expect(versionsOf(w1)).toEqual([]);
  },
  "a Factory aceita a entrega": ({ answer }) => {
    expect(answer).toMatchObject({ kind: "acceptable" });
  },
  "o último commit dele é a versão vigente de W1, com {code} e sem {code}": async (
    { answer, inside, versionsOf, folderOf, expectSound },
    path,
    other,
  ) => {
    const version = await inside("git rev-parse refs/heads/factory/42-9f3a1c2e");
    expect(answer).toMatchObject({ version, change: { produced: true, exists: true } });
    expect(versionsOf(w1)).toEqual([version]);
    const files = await git(folderOf(777), ["ls-tree", "-r", "--name-only", version]);
    expect(files.split("\n")).toContain(path);
    expect(files).not.toContain(other);
    await expectSound();
  },
});
