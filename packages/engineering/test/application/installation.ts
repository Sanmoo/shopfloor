import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { declarationCheckStandIn } from "@factory/resources/api-test/declaration-check";
import { textOf } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import { createWaiting } from "../../src/adapters/waiting.ts";
import { createBringTarget } from "../../src/application/bring-target.ts";
import { createCopies } from "../../src/application/copies.ts";
import { createEffectiveDeclaration } from "../../src/application/effective-declaration.ts";
import type { DeclarationRequest } from "../../src/application/ports.ts";
import type { Change } from "../../src/domain/change.ts";
import type { Repository } from "../../src/domain/repository.ts";
import {
  committedFilesInMemory,
  definitionFilesInMemory,
  type DefinitionState,
} from "../doubles/files.ts";
import { type GitHubState, targetsIn } from "../doubles/github.ts";
import { answersInMemory, changesInMemory, repositoriesInMemory } from "../doubles/records.ts";
import { type Graph, localRepositoriesInMemory, type LocalState } from "../doubles/repositories.ts";
import { endless } from "../doubles/writes.ts";

const dockerfile = (tag: number) => ({ ".factory/Dockerfile": `FROM debian:${tag}\n` });
const graph: Graph = new Map([
  ["a1", { parents: [], files: dockerfile(1) }],
  ["a2", { parents: ["a1"], files: dockerfile(2) }],
  ["empty", { parents: ["a1"], files: { "code.txt": "x" } }],
  ["wrong", { parents: ["a1"], files: { ".factory/link": null, ".factory/setup.sh": "x" } }],
  // The history of the target was written again.
  ["b1", { parents: [], files: dockerfile(3) }],
]);
export const w1 = "9f3a1c2e-1";
export const w2 = "0b1c2d3e-2";
export const minute = 60_000;

/** W1 and W2 start from `main`, of `acme/app`, whose tip is `a1`. The Installation does not have the repository. */
export function installation() {
  const clock = controlledClock("2026-12-26T10:00:00.000Z");
  const writes = endless();
  const github: GitHubState = {
    repositories: [{ number: 777, node: "R_777", name: "acme/app", branches: { main: "a1" } }],
    isDown: false,
  };
  const change: Change = {
    asked: { definition: "acme/factory-definition@1", target: "app", ticketSlug: "42", footer: "" },
    repository: "acme/app",
    base: "main",
    branch: "factory/42-9f3a1c2e",
    openPullRequestAs: "draft",
    environment: { from: "target" },
    identity: null,
    startCommit: null,
    endedAt: null,
  };
  const changes = new Map([
    [w1, change],
    [w2, { ...change, branch: "factory/43-0b1c2d3e" }],
  ]);
  const records = new Map<number, Repository>();
  const local: LocalState = {
    repositories: new Map(),
    troubles: [],
    wait: async () => {},
    copies: 0,
    reading: null,
  };
  const answers = new Map<string, string>();
  const definition: DefinitionState = new Map();
  const operatingCondition = operatingConditionStandIn();

  /** Another process, over the same records. */
  function create() {
    const stopping = new AbortController();
    const doubles = {
      changes: changesInMemory(changes, writes),
      records: repositoriesInMemory(records, writes),
      repositories: localRepositoriesInMemory(graph, github, local, writes),
      answers: answersInMemory(answers, writes),
      committedFiles: committedFilesInMemory(graph, local),
      definitionFiles: definitionFilesInMemory(definition),
    };
    const copies = createCopies({
      ...doubles,
      operatingCondition,
      now: () => textOf(clock.now()),
      endsWithin: createWaiting(clock, stopping.signal),
      wake: () => {},
    });
    const bringTarget = createBringTarget({
      ...doubles,
      targets: targetsIn(github),
      copies,
      stopping: stopping.signal,
    });
    const effectiveDeclaration = createEffectiveDeclaration({
      ...doubles,
      bringTarget,
      declarationCheck: declarationCheckStandIn(),
    });
    /** What the loop does in one look. */
    async function work() {
      const plans = copies.objects().map((object) => copies.plan(object, clock.now()));
      const due = plans.flatMap((plan) => plan.due);
      return await Promise.all(due.map(({ run }) => run(stopping.signal)));
    }
    /** Asks, and lets the loop look once. */
    async function withLoop<Answer>(asked: Promise<Answer>): Promise<Answer> {
      const [answer] = await Promise.all([asked, clock.advance(0).then(work)]);
      return answer;
    }
    return {
      bringTarget,
      effectiveDeclaration,
      work,
      /** The next try of the copy, which is not before this. */
      next: () => copies.objects().map((object) => copies.plan(object, clock.now()).next),
      ask: (unit: string) => withLoop(bringTarget(unit)),
      declare: (request: DeclarationRequest) => withLoop(effectiveDeclaration(request)),
    };
  }
  return {
    clock,
    writes,
    github,
    changes,
    records,
    local,
    answers,
    definition,
    operatingCondition,
    create,
  };
}
