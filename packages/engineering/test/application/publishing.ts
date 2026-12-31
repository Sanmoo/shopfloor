import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { assert, expect } from "vitest";
import type { Answer } from "../../src/domain/publication.ts";
import { addPullRequest, factory } from "../doubles/github.ts";
import { minute, w1 } from "./installation.ts";
import { begin } from "./working.ts";

export const publishing = { unit: w1, run: "r1", position: "1" };
export const first = {
  ...publishing,
  attempt: 1,
  request: 1,
  version: "c1",
  title: "Aceitar cartão",
  body: "Texto",
  show: [],
};
export const branch = "factory/42-9f3a1c2e";
export const reference = (name: string) => ({ kind: "reference", reference: `refs/heads/${name}` });
export const marker = `<!-- factory:pull-request:k3v9x2m7q1ab ${w1} -->`;
export const own = { head: branch, author: factory, body: marker };
const reason = "o Trabalho foi cancelado";
const yes = { run: "r1", answer: { kind: "yes" } } as const;

/** The version of W1 is `c1`, and it may be published. */
export async function accepted(commit = "c1") {
  const place = await begin();
  place.leave(commit);
  expect(await place.inspect()).toMatchObject({ kind: "acceptable", version: commit });
  place.workAuthorization.units.set(w1, yes);
  const [app] = place.github.repositories;
  let applied = 0;
  return {
    ...place,
    app: app!,
    sent: place.github.sent!,
    opened: place.github.opened!,
    ask: (other: Partial<typeof first> | { version: null } = {}) =>
      place.create().publish.request({ ...first, ...other }),
    answer: async (attempt = 1): Promise<Partial<Answer>> => {
      const { number: _, ...answer } = (await place
        .create()
        .publish.state({ ...publishing, attempt })) as Answer;
      return answer;
    },
    /** Another Definition is applied, where this target lets, or not, a workflow change. */
    apply: (changesWorkflows: boolean, name = "app", repository = "Acme/App") => {
      const target = { ...sampleDefinition().targets["shop"]!, repository, changesWorkflows };
      const commit = String(++applied).padStart(40, "0");
      const version = `acme/factory-definition@${commit}` as const;
      place.applied.keep(sampleDefinition({ version, targets: { [name]: target } }));
      place.applied.apply(version);
      return version;
    },
    /** Looks until there is nothing else to look at. */
    finish: async () => {
      for (let looks = 0; looks < 40 && place.publications.size > 0; looks += 1) {
        const waits = await place.create().send();
        if (waits.length === 0) return;
        await place.clock.advance(30 * minute);
      }
      assert.fail("it never ends");
    },
    branchOf: () => app!.branches[branch],
    /** What Execution was told, by the number of each one. */
    told: () => place.nativeAnswers.noted.map(({ answer: { number, kind } }) => [number, kind]),
    /** Another version, which the Installation has. */
    promote: (tip: string) => {
      const { objects, refs } = place.local.repositories.get(777)!;
      objects.add(tip);
      refs.set(`refs/units/${w1}/${tip}`, tip);
      place.change({ versions: [...place.changeOf().versions, { tip, promotedAt: "" }] });
    },
  };
}
export type Place = Awaited<ReturnType<typeof accepted>>;

export const underWay = { kind: "under-way" };
/** Of the first pull request of the repository. */
export const done = {
  kind: "done",
  branch,
  tip: "c1",
  pullRequest: { number: 1, url: "https://github.com/acme/app/pull/1" },
};
export const noEffect = {
  kind: "no-effect",
  fact: {
    code: "absent-after-sending",
    text: "o GitHub não respondeu, e o efeito não apareceu",
  },
  details: null,
};
export const refusedBy = (code: string, text: string, details: object | null = null) => ({
  kind: "refused",
  fact: { code, text },
  details,
});
type Condition = {
  /** What the request brings, when it is not `c1`. */
  readonly asks?: { readonly version: string | null };
  readonly set: (place: Place) => unknown;
  /** Of the first one that does not hold. */
  readonly fact: { readonly code: string; readonly text: string };
  readonly details?: object;
  /** It may pass by itself. */
  readonly isTransient?: true;
};
const superseded = {
  code: "superseded",
  text: "esta execução ou esta versão não é mais a atual",
};
export const nameTaken = {
  code: "branch-name-taken",
  text: "já existe uma referência com o nome da branch",
};
export const noAnswer = { code: "no-answer", text: "o GitHub não respondeu a tempo" };
export const branchChanged = { code: "branch-changed", text: "a branch mudou no GitHub" };
export const conditions = {
  "the unit ended": {
    set: ({ change }) => change({ endedAt: "2026-12-26T10:00:00.000Z" }),
    fact: { code: "unit-ended", text: "o Trabalho terminou" },
  },
  "the run is over": { set: ({ change }) => change({ overRuns: ["r1"] }), fact: superseded },
  "the Installation is stopping": {
    set: ({ operatingCondition }) => (operatingCondition.isStopping = true),
    fact: {
      code: "operating-condition",
      text: "a Instalação ficou em parada até as consultas acabarem",
    },
    isTransient: true,
  },
  "the Work was cancelled": {
    set: ({ workAuthorization }) =>
      workAuthorization.units.set(w1, { run: "r1", answer: { kind: "no", reason } }),
    fact: { code: "not-authorized", text: reason },
  },
  "nobody could read the ticket": {
    set: ({ workAuthorization }) =>
      workAuthorization.units.set(w1, { run: "r1", answer: { kind: "inconclusive" } }),
    fact: {
      code: "authorization-inconclusive",
      text: "a Factory ficou sem conseguir ler o Ticket até as consultas acabarem",
    },
    isTransient: true,
  },
  "there is no version": {
    asks: { version: null },
    set: () => {},
    fact: {
      code: "nothing-to-publish",
      text: "o processo pediu para publicar sem que o código mudasse",
    },
  },
  "another version is the current one": {
    set: ({ promote }) => promote("c2"),
    fact: superseded,
  },
  "it has a commit of the Factory": {
    asks: { version: "e1" },
    set: ({ promote }) => promote("e1"),
    fact: {
      code: "emergency-commit",
      text: "a versão tem um commit de segurança que não pode ser publicado",
    },
  },
  "it is damaged": {
    set: ({ local }) => (local.checking = "damaged"),
    fact: { code: "version-damaged", text: "a versão guardada não está íntegra" },
  },
  "GitHub does not answer": {
    set: ({ github }) => (github.isDown = true),
    fact: noAnswer,
    isTransient: true,
  },
  "the Factory does not find the repository": {
    set: ({ github }) => (github.repositories = []),
    fact: { code: "no-access", text: "a Factory não tem acesso ao repositório" },
    isTransient: true,
  },
  "two pull requests have the marker": {
    set: ({ app }) => [
      addPullRequest(app, { ...own, state: "closed" }),
      addPullRequest(app, { ...own, state: "closed" }),
    ],
    fact: {
      code: "several-pull-requests",
      text: "há mais de um PR com a marca deste Trabalho",
    },
  },
  "its pull request is closed": {
    set: ({ app }) => addPullRequest(app, { ...own, state: "closed", base: "release" }),
    fact: { code: "pull-request-closed", text: "o PR está fechado" },
  },
  "its pull request goes to another branch": {
    set: ({ app }) => addPullRequest(app, { ...own, base: "release" }),
    fact: { code: "target-changed", text: "o destino do PR mudou para `release`" },
  },
  "a person has a pull request of the branch": {
    set: ({ app }) => addPullRequest(app, { head: branch }),
    fact: {
      code: "foreign-pull-request",
      text: "já há um PR aberto para a branch, o #1, que a Factory não criou",
    },
  },
  "the branch already existed": {
    set: ({ app }) => (app.branches[branch] = "d1"),
    fact: nameTaken,
    details: reference(branch),
  },
  "another branch has a part of the name": {
    set: ({ app }) => (app.branches["factory"] = "a1"),
    fact: nameTaken,
    details: reference("factory"),
  },
} satisfies Record<string, Condition>;
export type Name = keyof typeof conditions;
export const names = Object.keys(conditions) as Name[];
export const conditionOf = (name: Name): Condition => conditions[name];
export const heldBy = (name: Name) => {
  const { fact, details = null } = conditionOf(name);
  return { kind: "held", fact, details };
};
