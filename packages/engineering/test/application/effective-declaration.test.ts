import { setImmediate } from "node:timers/promises";
import { assert, expect, test } from "vitest";
import type { DeclarationRequest } from "../../src/application/ports.ts";
import { installation, minute, w1, w2 } from "./installation.ts";

const ask = (request: number, unit = w1): DeclarationRequest => ({
  unit,
  run: "r1",
  position: "0",
  attempt: 1,
  request,
});
const identified = (tag: number) => ({
  kind: "identified",
  files: [
    {
      path: "Dockerfile",
      content: new TextEncoder().encode(`FROM debian:${tag}\n`),
      executable: false,
    },
  ],
});
const inconclusive = { kind: "inconclusive" };
const blocked = (code: string, text: string) => ({ kind: "blocked", fact: { code, text } });
const damaged = blocked("version-damaged", "a versão guardada não está íntegra");
const unreadable = blocked(
  "definition-unreadable",
  "a cópia guardada da Definição deste Trabalho está estragada",
);

/** W1 and W2 already have the repository, and `main` goes where the test says. */
async function copied() {
  const place = installation();
  const { github, create } = place;
  await create().ask(w1);
  await create().ask(w2);
  const moveTo = (tip: string) => void (github.repositories[0]!.branches["main"] = tip);
  return { ...place, moveTo };
}

test("a request is answered for good from the commit that it read, and the next one reads again", async () => {
  const { answers, create, moveTo } = await copied();
  const { effectiveDeclaration } = create();

  expect(await effectiveDeclaration(ask(1))).toEqual(identified(1));
  moveTo("a2");
  expect(await effectiveDeclaration(ask(1))).toEqual(identified(1));
  expect(await effectiveDeclaration(ask(2))).toEqual(identified(2));
  const after = create();
  expect(await after.effectiveDeclaration(ask(1))).toEqual(identified(1));
  expect(await after.effectiveDeclaration(ask(2))).toEqual(identified(2));

  expect([...answers.declared]).toEqual([
    [`${w1}/r1/0/1/1`, "a1"],
    [`${w1}/r1/0/1/2`, "a2"],
  ]);
});

test("two that ask for the same at once get the same, although the target moves", async () => {
  const { local, create, moveTo } = await copied();
  let readings = 0;
  local.wait = async () => {
    if ((readings += 1) === 1) return;
    // The first one has already read it.
    await setImmediate();
    moveTo("a2");
  };
  const { effectiveDeclaration } = create();

  const answers = await Promise.all([1, 1, 2].map((request) => effectiveDeclaration(ask(request))));

  expect(answers).toEqual([identified(1), identified(1), identified(2)]);
});

test("once the code is in a sandbox, a new request reads where it started, and not GitHub", async () => {
  const { github, changes, create, moveTo } = await copied();
  const { effectiveDeclaration } = create();
  await effectiveDeclaration(ask(1));
  moveTo("a2");
  await effectiveDeclaration(ask(2));
  changes.set(w1, { ...changes.get(w1)!, startCommit: "a2" });
  moveTo("b1");
  github.isDown = true;

  expect(await effectiveDeclaration({ ...ask(3), attempt: 2 })).toEqual(identified(2));
  // What was already answered does not change.
  expect(await effectiveDeclaration(ask(1))).toEqual(identified(1));
});

test("a unit that ended gets no new Declaration, and nobody asks GitHub", async () => {
  const { github, changes, create } = await copied();
  const { effectiveDeclaration } = create();
  await effectiveDeclaration(ask(1));
  changes.set(w1, { ...changes.get(w1)!, endedAt: "2026-12-26T11:00:00.000Z" });
  github.isDown = true;

  expect(await effectiveDeclaration(ask(2))).toEqual(blocked("unit-ended", "o Trabalho terminou"));
  expect(await effectiveDeclaration(ask(1))).toEqual(identified(1));
  await expect(effectiveDeclaration(ask(1, "nobody"))).rejects.toThrow("nobody does not exist");
});

type Place = Awaited<ReturnType<typeof copied>>;
const answers: {
  when: string;
  begin: (place: Place) => void;
  expected: object;
  repair: (place: Place) => void;
}[] = [
  {
    when: "GitHub does not answer",
    begin: ({ github }) => void (github.isDown = true),
    expected: inconclusive,
    repair: ({ github }) => void (github.isDown = false),
  },
  {
    when: "the target does not exist",
    begin: ({ github }) => void (github.repositories[0]!.branches = {}),
    expected: blocked("target-missing", "a branch `main` não existe"),
    repair: ({ moveTo }) => moveTo("a1"),
  },
  {
    when: "the target has no Declaration",
    begin: ({ moveTo }) => moveTo("empty"),
    expected: blocked("declaration-missing", "a Declaração de ambiente não existe em `.factory/`"),
    repair: ({ moveTo }) => moveTo("a1"),
  },
  {
    when: "the Declaration is not valid, with every problem",
    begin: ({ moveTo }) => moveTo("wrong"),
    expected: blocked(
      "declaration-invalid",
      "a Declaração de ambiente é inválida: not-a-file: link no-dockerfile: Dockerfile",
    ),
    repair: ({ moveTo }) => moveTo("a1"),
  },
  {
    when: "it has too many files",
    begin: ({ local }) => void (local.reading = "too-large"),
    expected: blocked(
      "declaration-invalid",
      "a Declaração de ambiente é inválida: A pasta tem arquivos demais.",
    ),
    repair: ({ local }) => void (local.reading = null),
  },
  {
    when: "`git` does not answer",
    begin: ({ local }) => void (local.reading = "failed"),
    expected: inconclusive,
    repair: ({ local }) => void (local.reading = null),
  },
];
test.for(answers)(
  "what is not identified is not kept: $when",
  async ({ begin, expected, repair }) => {
    const place = await copied();
    begin(place);
    const { effectiveDeclaration } = place.create();
    expect(await effectiveDeclaration(ask(1))).toEqual(expected);
    expect(place.answers.declared.size).toBe(0);

    repair(place);
    expect(await effectiveDeclaration(ask(1))).toEqual(identified(1));
  },
);

test("with the environment in the Definition, the target is read too, and its commit is kept", async () => {
  const { github, changes, answers, definition, local, create, moveTo } = await copied();
  const environment = { from: "definition", name: "shop" } as const;
  changes.set(w1, { ...changes.get(w1)!, environment });
  const { effectiveDeclaration } = create();
  moveTo("a2");
  expect(await effectiveDeclaration(ask(1))).toEqual(unreadable);

  const place = "acme/factory-definition@1/environments/shop";
  definition.set(place, { Dockerfile: "FROM debian:9\n" });
  expect(await effectiveDeclaration(ask(1))).toEqual(identified(9));
  expect([...answers.declared.values()]).toEqual(["a2"]);
  expect(local.repositories.get(777)!.refs.get(`refs/units/${w1}/a2`)).toBe("a2");
  github.isDown = true;
  expect(await effectiveDeclaration(ask(1))).toEqual(identified(9));

  definition.clear();
  expect(await effectiveDeclaration(ask(1))).toEqual(unreadable);
});

test("a repository whose folder is gone is copied again, and the same request reads the same commit", async () => {
  const { github, local, create, moveTo } = await copied();
  const { effectiveDeclaration, declare } = create();
  await effectiveDeclaration(ask(1));
  moveTo("a2");
  local.repositories.clear();

  github.isDown = true;
  expect(await effectiveDeclaration(ask(1))).toEqual(inconclusive);
  github.isDown = false;
  expect(await declare(ask(1))).toEqual(identified(1));
  expect(local.repositories.get(777)!.refs.get(`refs/units/${w1}/a1`)).toBe("a1");

  // Another unit may be the one that brings it back.
  local.repositories.clear();
  await declare(ask(1, w2));
  expect(await declare(ask(1))).toEqual(identified(1));
  expect(local.repositories.get(777)!.refs.get(`refs/units/${w1}/a1`)).toBe("a1");

  // And GitHub may not have that commit any more.
  moveTo("b1");
  local.repositories.clear();
  expect(await declare(ask(1))).toEqual(damaged);
});

const writesOfAll = 8;
test("the first Declaration has as many writes as the falls below", async () => {
  const { writes, create } = installation();
  await create().declare(ask(1));
  expect(writes.done).toBe(writesOfAll);
});

test.each(Array.from({ length: writesOfAll + 1 }, (_, last) => last))(
  "a fall after %i writes of the first Declaration: the environment and the commit that is kept are of the same reading",
  async (last) => {
    const { clock, writes, github, answers, local, create } = installation();
    writes.last = last;
    const before = create().declare(ask(1));
    await Promise.allSettled([before, clock.advance(0).then(() => clock.advance(minute))]);
    expect(writes.done).toBe(last);

    writes.last = Number.POSITIVE_INFINITY;
    github.repositories[0]!.branches["main"] = "a2";
    const { work, declare } = create();
    await work();
    // Only the last write is the answer. Before it, nobody received one.
    const [tag, commit] = last < writesOfAll ? [2, "a2"] : [1, "a1"];
    expect(await declare(ask(1))).toEqual(identified(tag));
    expect([...answers.declared.values()]).toEqual([commit]);
    assert(local.repositories.get(777)!.refs.has(`refs/units/${w1}/${commit}`));
  },
);
