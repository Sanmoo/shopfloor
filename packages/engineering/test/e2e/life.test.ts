import { existsSync } from "node:fs";
import { scenarios } from "@factory/shared/scenarios";
import { assert, expect, type TestContext, vi } from "vitest";
import { addPullRequest } from "../doubles/github.ts";
import { git, mergeTo } from "../git.ts";
import { engineeringFor, w1 } from "./engineering.ts";
import { branch, type Working, workingIn } from "./working.ts";

const asked = { unit: w1, run: "r1", position: "1", attempt: 1, request: 1 };
const show = [
  { kind: "alerts", alerts: ["Falta testar o estorno."] },
  { kind: "text", title: "Verificação", text: "42 testes passam." },
] as const;

async function begin(t: TestContext) {
  const place = await engineeringFor(t);
  return {
    ...place,
    others: 0,
    commits: {} as Record<string, string>,
    blocks: 0,
    working: undefined as Working | undefined,
  };
}
type World = Awaited<ReturnType<typeof begin>>;

/** The work loop runs `git` for real, and a minute is a cycle. */
const until = (world: World, check: () => void | Promise<void>) =>
  vi.waitFor(
    async () => {
      await world.clock.advance(20_000);
      await check();
    },
    { timeout: 9_000, interval: 5 },
  );
const pullRequestOf = ({ state }: World) =>
  state.repositories[0]!.pullRequests.find(({ head }) => head === branch)!;

async function commit(world: World, name: string) {
  world.commits[name] = await world.working!.commit(name);
}
async function inform(world: World, text: string) {
  world.blocks += 1;
  const block = { unit: w1, version: world.blocks, text: `**Trabalho:** ${text}` };
  const answer = await world.module().pullRequestActs.informWorkBlock(block);
  expect(answer).toEqual({ kind: "recorded" });
}
async function expectComment(world: World, rows: readonly (readonly string[])[]) {
  const parts = rows.map(([part]) => part!);
  const body = () => pullRequestOf(world).comments[0]?.body ?? "";
  await until(world, () => assert(parts.every((part) => body().includes(part))));
  const places = parts.map((part) => body().indexOf(part));
  expect(places).toEqual(places.toSorted((one, other) => one - other));
  expect(pullRequestOf(world).comments).toHaveLength(1);
}

scenarios(import.meta.filename, begin, {
  "que a Instalação ainda não tem o repositório {code}": ({ folderOf }, name) => {
    assert(name === "acme/shop" && !existsSync(folderOf(777)));
  },
  "que outras pessoas já abriram {int} PRs nele": (world, count) => {
    world.others = count;
  },
  "o Trabalho W1 é registrado, e um agente começa": async (world) => {
    world.working = await workingIn(world);
    for (let n = 0; n < world.others; n += 1)
      addPullRequest(world.state.repositories[0]!, { head: `ana/${n}` });
  },
  "a Instalação tem o repositório, e o ambiente do agente é o do commit em que W1 começa": async (
    world,
  ) => {
    expect(existsSync(world.folderOf(777))).toBe(true);
    expect(await world.bring(w1)).toMatchObject({ commit: world.working!.start });
  },
  "o agente compara o que faz com a `main`, sem nenhum acesso ao GitHub": async ({ working }) => {
    const { inside } = working!;
    await inside("echo mais >> code.txt");
    expect(await inside("git diff --name-only origin/main; git remote")).toBe("code.txt");
  },
  "o agente faz o commit {code} e pede para o guardar": async (world, name) => {
    await commit(world, name);
    const { kind } = await world.working!.requestPreservation("1");
    expect(kind).toBe("answered");
  },
  "faz {code} e {code}, e entrega": async (world, first, last) => {
    for (const name of [first, last]) await commit(world, name);
    expect((await world.working!.inspect(1)).kind).toBe("acceptable");
  },
  "{code} e {code} estão guardados, e a versão {int} é {code}": async (
    world,
    first,
    last,
    number,
    tip,
  ) => {
    const change = await world.module().changeSituation.read({ unit: w1 });
    assert(change.kind === "known");
    expect(change.points).toEqual([world.commits[first], world.commits[last]]);
    expect(change.versions).toMatchObject([{ number, tip: world.commits[tip] }]);
  },
  "Condução informa o estado «espera a revisão do PR»": (world) =>
    inform(world, "espera a revisão do PR"),
  "o processo publica, com um alerta e um texto para o time": async (world) => {
    world.workAuthorization.units.set(w1, { run: "r1", answer: { kind: "yes" } });
    const version = world.versionsOf(w1).at(-1)!;
    const texts = { title: "Aceitar cartão", body: "O checkout aceita cartão.", show };
    await world.module().publishActivity.request({ ...asked, ...texts, version });
  },
  "a branch de W1 está em {code}, e o PR é o #{int}": async (world, name, number) => {
    await until(world, async () => {
      const { kind } = await world.module().publishActivity.state(asked);
      assert(kind === "done", kind);
    });
    expect(world.state.repositories[0]!.branches[branch]).toBe(world.commits[name]);
    expect(pullRequestOf(world).number).toBe(number);
  },
  "o PR tem um comentário só, com estas partes, nesta ordem:": expectComment,
  "uma pessoa integra o PR na `main`": async (world) => {
    const path = await world.provider.repository("acme/shop");
    const mergeCommit = await mergeTo(path, "refs/heads/main", `refs/heads/${branch}`, "merge");
    Object.assign(pullRequestOf(world), { state: "merged", mergeCommit });
    expect(await git(path, ["rev-parse", "main"])).toBe(mergeCommit);
  },
  "Condução é informada, uma vez, de que o PR #{int} chegou ao destino": async (world, number) => {
    const { received } = world.observedIntegration;
    await until(world, () => assert(received.length > 0));
    await world.clock.advance(120_000);
    expect(received).toEqual([{ unit: w1, pullRequest: number, branch: null }]);
  },
  "Condução informa o estado «entregue»": (world) => inform(world, "entregue"),
  "o Trabalho termina": async ({ module, clock }) => {
    await module().workUnits.end({ unit: w1, endedAt: clock.now().toString() });
  },
  "nada mais fica por fazer": async (world) => {
    const { database, provider } = world;
    await until(world, () => {
      const rows = database.read.all("SELECT rest FROM comments");
      assert.deepEqual(rows, [{ rest: "with-outcome" }]);
    });
    const readiness = await world.module().readinessSituation.read({ unit: w1 });
    expect(readiness).toMatchObject({ comment: { state: "current", cause: null } });
    const asks = provider.calls.length;
    await world.clock.advance(600_000);
    expect(provider.calls.length).toBe(asks);
    await world.expectSound();
  },
});
