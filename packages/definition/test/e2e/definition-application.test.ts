import {
  definitionApplicationContractTests,
  definitionApplicationStandIn,
  type Expected,
  type Situation,
} from "../../api-test/definition-application.ts";
import type { Change } from "../../src/api/definition-application.ts";
import type { DefinitionVersion, Diagnostic } from "../../src/api/types.ts";
import { notRead } from "../../src/domain/diagnostic.ts";
import { changed, example } from "../domain/example.ts";
import { definitionFor } from "./definition.ts";

const [c1, c2, c3] = ["1".repeat(40), "2".repeat(40), "3".repeat(40)] as const;
const first: DefinitionVersion = `acme/factory-definition@${c1}`;
const second: DefinitionVersion = `acme/factory-definition@${c2}`;
const third: DefinitionVersion = `acme/factory-definition@${c3}`;

const next = changed(
  "factory.yaml",
  "{ repository: acme/shop",
  "{ changesWorkflows: true, repository: acme/shop",
  changed("prompts/build.md", "Implemente", "Faça"),
);
const wrong = changed(
  "factory.yaml",
  "    repository: acme/api",
  "    repository: acme/api\n    implementation: standart",
  changed("processes/standard.yaml", "sandbox: heavy", "sandbox: heavi"),
);

/** From the first version to the second, or back. */
const changesOf = (before: string, after: string): Change[] => [
  {
    path: "targets.shop.changesWorkflows",
    change: "changed",
    before,
    after,
    reachesRunning: true,
  },
  {
    path: "prompts/build.md",
    change: "changed",
    before: null,
    after: null,
    reachesRunning: false,
  },
];
const errors: Diagnostic[] = [
  {
    severity: "error",
    code: "unknown-reference",
    path: "targets.api.implementation",
    message: "Não existe o processo `standart`.",
    fix: "Crie `processes/standart.yaml` ou corrija o nome.",
    affected: [],
    file: "factory.yaml",
    line: 14,
    column: 21,
  },
  {
    severity: "error",
    code: "invalid-value",
    path: "processes/standard.entries.implement[0].sandbox",
    message: "`processes/standard.entries.implement[0].sandbox` não aceita este valor.",
    fix: "Use `heavy`.",
    affected: [],
    file: "processes/standard.yaml",
    line: 10,
    column: 16,
  },
];
const missing = notRead("O `git` não leu a fonte: not our ref.", "Confira o commit.").problem;
const undecided: Diagnostic = { ...missing, message: "O alvo `shop` não respondeu." };

const refused = { version: second, base: first, changes: null, diagnostics: errors } as const;
const valid = { base: first, changes: changesOf("false", "true"), diagnostics: [] } as const;
const expected: Readonly<Record<Situation, Expected & { readonly commit: string }>> = {
  first: {
    commit: c1,
    apply: { kind: "applied", version: first, base: null, changes: null, diagnostics: [] },
  },
  next: {
    commit: c2,
    check: { ...valid, kind: "valid", commit: c2, repaired: false },
    apply: { ...valid, kind: "applied", version: second },
  },
  wrong: {
    commit: c2,
    check: { ...refused, kind: "refused", commit: c2, repaired: false },
    apply: { ...refused, kind: "refused" },
  },
  applied: { commit: c1, apply: { kind: "nothing-to-apply" } },
  broken: { commit: c1, apply: { kind: "restored" } },
  damaged: {
    commit: c1,
    check: {
      kind: "valid",
      commit: c1,
      base: second,
      changes: changesOf("true", "false"),
      diagnostics: [],
      repaired: true,
    },
  },
  missing: {
    commit: c2,
    check: {
      kind: "inconclusive",
      commit: c2,
      base: first,
      changes: null,
      diagnostics: [missing],
      repaired: false,
    },
    apply: { kind: "inconclusive", diagnostics: [missing] },
  },
  undecided: {
    commit: c2,
    check: {
      ...valid,
      kind: "inconclusive",
      commit: c2,
      diagnostics: [undecided],
      repaired: false,
    },
  },
  bound: { commit: c2, apply: { kind: "superseded", cause: "binding" } },
  promoted: { commit: c2, apply: { kind: "superseded", cause: "definition" } },
  reconfigured: { commit: c2, apply: { kind: "superseded", cause: "configuration" } },
  "not-configured": {
    commit: c2,
    check: { kind: "no-configuration" },
    apply: { kind: "no-configuration" },
  },
  stopping: { commit: c2, check: { kind: "not-now" }, apply: { kind: "not-now" } },
};

definitionApplicationContractTests("stand-in", async () => {
  const application = definitionApplicationStandIn();
  return {
    open: async () => application,
    async prepare(situation) {
      const { commit, ...said } = expected[situation];
      application.tip = commit;
      application.expected.set(commit, said);
      if (situation !== "first") application.applied = first;
      return { commit, ...said };
    },
    applied: async () => application.applied,
  };
});

definitionApplicationContractTests("real", async (t) => {
  const { module, restart, keep, apply, damage, state, commits, neighbors } =
    await definitionFor(t);
  const { candidateValidation, liveBindings, operatingCondition } = neighbors;
  const { trustSource, reservedReferences } = neighbors;
  const configured = trustSource.values;
  /** What happens once, when who sees the live uses is asked. */
  const atTheEnd = (event: () => unknown) => () => {
    const { steering } = candidateValidation;
    const { answerTo } = steering;
    steering.answerTo = async (request) => {
      steering.answerTo = answerTo;
      await event();
      return await answerTo(request);
    };
  };
  const situations: Readonly<Record<Situation, () => unknown>> = {
    first: () => {},
    next: () => (state.tips = { trunk: c2 }),
    wrong: () => (commits[c2] = wrong),
    applied: () => {},
    broken: () => damage(first, "prompts/build.md"),
    async damaged() {
      await keep(second, next);
      await apply(second);
      await damage(first, "prompts/build.md");
    },
    missing: () => (state.problem = missing),
    undecided: () =>
      (candidateValidation.engineering.answerTo = () => ({
        kind: "inconclusive",
        findings: [undecided],
      })),
    bound: atTheEnd(() => liveBindings.steering.bind("acme/app#41 (w1)", first)),
    promoted: atTheEnd(async () => {
      commits[c3] = example;
      await apply(third);
    }),
    reconfigured: atTheEnd(() => (reservedReferences.values = { references: ["another"] })),
    "not-configured": () => (trustSource.values = null),
    stopping: () => (operatingCondition.isStopping = true),
  };
  return {
    open: async () => (await restart()).definitionApplication,
    async prepare(situation) {
      state.problem = null;
      trustSource.values = configured;
      operatingCondition.isStopping = false;
      Object.assign(commits, { [c1]: example, [c2]: next });
      if (situation !== "first") await apply(first);
      await situations[situation]();
      return expected[situation];
    },
    async applied() {
      const answer = await module().definitionContent.applied();
      return answer.kind === "applied" ? answer.version : null;
    },
  };
});
