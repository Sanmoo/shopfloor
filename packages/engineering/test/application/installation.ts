import { epochStandIn } from "@factory/administration/api-test/epoch";
import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { pollingCadenceStandIn } from "@factory/administration/api-test/polling-cadence";
import {
  definitionContentStandIn,
  sampleDefinition,
} from "@factory/definition/api-test/definition-content";
import { nativeAnswersStandIn } from "@factory/execution/api-test/native-answers";
import { declarationCheckStandIn } from "@factory/resources/api-test/declaration-check";
import { sandboxSituationStandIn } from "@factory/resources/api-test/sandbox-situation";
import { textOf } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import { observedIntegrationStandIn } from "../../api-test/observed-integration.ts";
import { workAuthorizationStandIn } from "../../api-test/work-authorization.ts";
import { createWaiting } from "../../src/adapters/waiting.ts";
import { createAdvance } from "../../src/application/advance.ts";
import { createBringTarget } from "../../src/application/bring-target.ts";
import { createChangeActs } from "../../src/application/change-acts.ts";
import { createChangeExport } from "../../src/application/change-export.ts";
import { createComment } from "../../src/application/comment.ts";
import { createCopies } from "../../src/application/copies.ts";
import { createDebts } from "../../src/application/debts.ts";
import { createDetermine } from "../../src/application/determine.ts";
import { createEpisodes } from "../../src/application/episodes.ts";
import { createFindWhatCame } from "../../src/application/find-what-came.ts";
import { createInTurn } from "../../src/application/in-turn.ts";
import { createInspect } from "../../src/application/inspect.ts";
import { createPrepare } from "../../src/application/prepare.ts";
import { createPreservationRisk } from "../../src/application/preservation-risk.ts";
import { createPreserve } from "../../src/application/preserve.ts";
import { createObserve } from "../../src/application/observe.ts";
import { createOpenPullRequest } from "../../src/application/open-pull-request.ts";
import { createReceiving } from "../../src/application/receiving.ts";
import { createPublishActivity } from "../../src/application/publish-activity.ts";
import { createPullRequestIntegration } from "../../src/application/pull-request-integration.ts";
import { createReadPullRequests } from "../../src/application/read-pull-requests.ts";
import { createRecordsClosure } from "../../src/application/records-closure.ts";
import { createRequestPreservation } from "../../src/application/request-preservation.ts";
import { createResourceChanges } from "../../src/application/resource-changes.ts";
import { createRunEndings } from "../../src/application/run-endings.ts";
import { createSendBranch } from "../../src/application/send-branch.ts";
import { createSettle } from "../../src/application/settle.ts";
import { createSituations } from "../../src/application/situations.ts";
import { createThreeSteps } from "../../src/application/three-steps.ts";
import { createEffectiveDeclaration } from "../../src/application/effective-declaration.ts";
import type { DeclarationRequest } from "../../src/application/ports.ts";
import type { Change } from "../../src/domain/change.ts";
import type { Comment } from "../../src/domain/comment.ts";
import { type Cycle, noCycle } from "../../src/domain/cycle.ts";
import type { OwnPullRequest } from "../../src/domain/own-pull-request.ts";
import type { Publication } from "../../src/domain/publication.ts";
import type { Repository } from "../../src/domain/repository.ts";
import { commitExportsInMemory, type FolderState } from "../doubles/commit-exports.ts";
import {
  committedFilesInMemory,
  definitionFilesInMemory,
  type DefinitionState,
} from "../doubles/files.ts";
import { codeHostIn, type GitHubState, readingsIn, targetsIn } from "../doubles/github.ts";
import {
  answersInMemory,
  type AnswerState,
  changesInMemory,
  commentsInMemory,
  cycleInMemory,
  publicationsInMemory,
  pullRequestsInMemory,
  receiptsInMemory,
  repositoriesInMemory,
} from "../doubles/records.ts";
import { type Graph, localRepositoriesInMemory, type LocalState } from "../doubles/repositories.ts";
import { type SandboxState, workspaceInMemory } from "../doubles/workspace.ts";
import { newPreservation, preservationInMemory } from "../doubles/preservation.ts";
import { endless } from "../doubles/writes.ts";

const dockerfile = (tag: number) => ({ ".factory/Dockerfile": `FROM debian:${tag}\n` });
export const graph: Graph = new Map([
  ["a1", { parents: [], files: dockerfile(1), message: "Fixes #1" }],
  ["a2", { parents: ["a1"], files: dockerfile(2) }],
  ["empty", { parents: ["a1"], files: { "code.txt": "x" } }],
  ["wrong", { parents: ["a1"], files: { ".factory/link": null, ".factory/setup.sh": "x" } }],
  // What an agent makes from it. The other one is of a history of its own.
  ["c1", { parents: ["a1"], files: { "pay.ts": "1" } }],
  ["x1", { parents: [], files: { "pay.ts": "x" } }],
  ["c2", { parents: ["c1"], files: { "pay.ts": "2" } }],
  ["c3", { parents: ["c2"], files: { "pay.ts": "3" } }],
  // Beside `c1`.
  ["d1", { parents: ["a1"], files: { "pay.ts": "d" } }],
  ["e1", { parents: ["c1"], files: { "pay.ts": "e" }, isEmergency: true }],
  ["e2", { parents: ["e1"], files: { "pay.ts": "e2" }, largeFiles: ["big.bin"] }],
  ["e3", { parents: ["c2"], files: { "pay.ts": "e3" }, isEmergency: true }],
  ["f1", { parents: ["c1"], files: { "pay.ts": "f" }, message: "Pay by card\n\nFixes #12" }],
  // It changes a workflow.
  ["w1", { parents: ["a1"], files: { ".github/workflows/ci.yml": "x" } }],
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
    repositories: [
      { number: 777, node: "R_777", name: "acme/app", branches: { main: "a1" }, pullRequests: [] },
    ],
    isDown: false,
    fates: [],
    sent: [],
    opened: [],
    commented: [],
    asked: [],
    halves: new Set(),
    breaking: new Set(),
  };
  const change: Change = {
    asked: {
      definition: "acme/factory-definition@1",
      target: "app",
      ticketSlug: "42",
      footer: "Closes acme/app#42",
    },
    repository: "acme/app",
    base: "main",
    branch: "factory/42-9f3a1c2e",
    openPullRequestAs: "draft",
    environment: { from: "target" },
    identity: null,
    startCommit: null,
    versions: [],
    loose: [],
    occurrences: [],
    sandboxes: [],
    left: [],
    looks: [],
    episodes: [],
    debts: [],
    overRuns: [],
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
    checking: null,
    bundling: null,
    bundles: new Map(),
    deliveries: new Map(),
    keeping: null,
    receiving: null,
    studying: null,
  };
  const answers: AnswerState = {
    declared: new Map(),
    ready: new Map(),
    inspected: new Map(),
    preserved: new Map(),
    told: new Map(),
    receipts: new Map(),
  };
  const sandboxes = new Map<string, SandboxState>();
  const folders: FolderState = new Map([["/home/ana", new Map()]]);
  const sandboxSituation = sandboxSituationStandIn();
  const preservation = newPreservation();
  let ids = 0;
  let episodesOpened = 0;
  const logged: object[] = [];
  const definition: DefinitionState = new Map();
  const operatingCondition = operatingConditionStandIn();
  const epoch = epochStandIn();
  const workAuthorization = workAuthorizationStandIn();
  const publications = new Map<string, Publication>();
  const pullRequests = new Map<string, OwnPullRequest>();
  const comments = new Map<string, Comment>();
  const kept: { cycle: Cycle } = { cycle: noCycle };
  /** The ceiling of each cycle that ended. */
  const ceilings: (number | null)[] = [];
  const pollingCadence = pollingCadenceStandIn();
  pollingCadence.values = { seconds: 60 };
  const nativeAnswers = nativeAnswersStandIn();
  const observedIntegration = observedIntegrationStandIn();
  /** What somebody asked the loop to look at. */
  const woken: string[] = [];
  /** What the team has now. The units began with another one. */
  const applied = definitionContentStandIn();
  const definitionNow = sampleDefinition();
  applied.keep(definitionNow);
  applied.apply(definitionNow.version);

  /** Another process, over the same records. */
  function create() {
    const stopping = new AbortController();
    const doubles = {
      changes: changesInMemory(changes, answers, writes),
      publications: publicationsInMemory(publications, answers, writes),
      pullRequests: pullRequestsInMemory(pullRequests, changes, answers, writes),
      comments: commentsInMemory(comments, pullRequests, changes, answers, writes),
      records: repositoriesInMemory(records, writes),
      repositories: localRepositoriesInMemory(graph, github, local, writes),
      answers: answersInMemory(answers, writes),
      receipts: receiptsInMemory(answers, writes),
      committedFiles: committedFilesInMemory(graph, local),
      commitExports: commitExportsInMemory(graph, local, folders),
      definitionFiles: definitionFilesInMemory(definition),
      workspace: workspaceInMemory(graph, local, sandboxes, writes),
    };
    const now = () => textOf(clock.now());
    const endsWithin = createWaiting(clock, stopping.signal);
    const copies = createCopies({
      ...doubles,
      operatingCondition,
      now,
      endsWithin,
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
    const threeSteps = createThreeSteps(clock, stopping.signal);
    const debts = createDebts({
      ...doubles,
      sandboxPreservation: preservationInMemory(sandboxSituation, preservation, writes),
    });
    const newId = () => `e${(episodesOpened += 1)}`;
    const episodes = createEpisodes({
      ...doubles,
      debts,
      newId,
      now,
      stopping: stopping.signal,
    });
    const received = { ...doubles, bringTarget, stopping: stopping.signal };
    const around = {
      ...doubles,
      bringTarget,
      sandboxSituation,
      debts,
      episodes,
      inTurn: createInTurn(),
      threeSteps,
      receiving: createReceiving({ ...received, threeSteps }),
      now,
      stopping: stopping.signal,
    };
    const requestPreservation = createRequestPreservation({
      ...around,
      elapsed: () => clock.elapsed(),
      endsWithin,
    });
    const inspect = createInspect(around);
    const { preserve, again } = createPreserve(around);
    const prepare = createPrepare({
      ...around,
      newId: () => `command-${(ids += 1)}`,
    });
    const codeHost = codeHostIn(github, graph, writes);
    const onFailure = (unit: string, error: unknown) => void logged.push({ unit, error });
    const readPullRequests = createReadPullRequests({
      ...doubles,
      readings: readingsIn(github, now, writes),
      onFailure,
      now,
    });
    const cycleRecords = cycleInMemory(kept, writes);
    const cycles = createObserve({
      ...doubles,
      cycles: cycleRecords,
      readings: { cycleEnded: ({ hourlyCeiling }) => void ceilings.push(hourlyCeiling) },
      readPullRequests,
      operatingCondition,
      pollingCadence,
      now,
    });
    const determine = createDetermine({
      ...doubles,
      cycles: cycleRecords,
      operatingCondition,
      observedIntegration,
      wake: (object) => void woken.push(object),
    });
    const comment = createComment({
      ...doubles,
      codeHost,
      operatingCondition,
      pollingCadence,
      newMarker: () => "k3v9x2m7q1ab",
      now,
      wake: (object) => void woken.push(object),
    });
    const settle = createSettle(doubles);
    const publishing = { ...doubles, settle, now };
    const publish = createPublishActivity({
      ...publishing,
      nativeAnswers,
      advance: createAdvance({
        ...publishing,
        codeHost,
        sendBranch: createSendBranch(codeHost),
        openPullRequest: createOpenPullRequest({ codeHost, newMarker: () => "k3v9x2m7q1ab", now }),
        definitionContent: applied,
        operatingCondition,
        workAuthorization,
      }),
      wake: () => {},
    });
    const integration = createPullRequestIntegration({
      ...doubles,
      settle,
      readPullRequests,
      determine,
      operatingCondition,
      onFailure,
      now,
      stopping: stopping.signal,
    });
    const changeActs = createChangeActs({
      ...doubles,
      settle,
      preserve: { again },
      integration,
      epoch,
      operatingCondition,
      now,
      wake: (object) => void woken.push(object),
    });
    /** What the loop does in one look. */
    async function work() {
      const plans = copies.objects().map((object) => copies.plan(object, clock.now()));
      const due = plans.flatMap((plan) => plan.due);
      return await Promise.all(due.map(({ run }) => run(stopping.signal)));
    }
    const plansOf = () => publish.objects().map((object) => publish.plan(object, clock.now()));
    /** Tells Execution all that it does not know. */
    async function inform(): Promise<void> {
      const due = plansOf().flatMap((plan) => plan.due.filter(({ name }) => name === "inform"));
      for (const { run } of due) await run(stopping.signal);
      if (due.length > 0) await inform();
    }
    /** Asks, and lets the loop look once. */
    async function withLoop<Answer>(asked: Promise<Answer>): Promise<Answer> {
      const [answer] = await Promise.all([asked, clock.advance(0).then(work)]);
      return answer;
    }
    return {
      bringTarget,
      effectiveDeclaration,
      prepare,
      inspect,
      preserve,
      requestPreservation,
      ...createPreservationRisk(around),
      ...createSituations({ ...doubles, nextCycleAt: cycles.nextAt, now }),
      /** Whether each pull request was integrated, read now. */
      integration,
      ...changeActs.acts,
      /** What the loop does in one look, for what the team asked. Answers what each operation did. */
      obey: async () => {
        const due = changeActs.objects().flatMap((object) => changeActs.plan(object).due);
        return await Promise.all(due.map(({ run }) => run(stopping.signal)));
      },
      closure: createRecordsClosure(doubles),
      ...createChangeExport(doubles),
      ...createResourceChanges(around),
      ...createRunEndings({ ...around, newId }),
      /** After a fall, before anything else. */
      findWhatCame: createFindWhatCame({
        ...doubles,
        receiving: createReceiving({ ...received, threeSteps: (step) => step() }),
        onFailure: (about) => void logged.push(about),
      }),
      /** What the loop does in one look, for what Resources has to be told. */
      settle: async () => {
        const due = debts.objects().flatMap((object) => debts.plan(object).due);
        for (const { run } of due) await run();
      },
      publish,
      /** What the loop does in one look, for the cycle. Answers what its operation did. */
      observe: async () => await cycles.plan().due[0]!.run(stopping.signal),
      /** What the loop does in one look at the merges. Answers what each operation did. */
      determine: async () => {
        const due = determine.objects().flatMap((object) => determine.plan(object).due);
        return await Promise.all(due.map(({ run }) => run(stopping.signal)));
      },
      ...comment,
      /** What the loop does in one look at the comments. Answers what each operation did, or when the next one is. */
      comment: async () => {
        const answers: unknown[] = [];
        for (const object of comment.objects()) {
          const { due, next } = comment.plan(object);
          for (const { run } of due) answers.push(await run(stopping.signal));
          if (next) answers.push(next.toString());
        }
        return answers;
      },
      /** What the loop compares to know whether an operation on the merges did anything. */
      marks: () =>
        determine.objects().flatMap((object) => determine.plan(object).due.map(({ mark }) => mark)),
      /** What the loop does in one look at the publications. Answers what each operation did, or when the next one is. */
      send: async () => {
        const waits: unknown[] = [];
        await inform();
        for (const { due, next } of plansOf()) {
          for (const { run } of due) waits.push(await run(stopping.signal));
          if (next) waits.push(next.toString());
        }
        await inform();
        return waits;
      },
      inform,
      stop: () => stopping.abort(),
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
    sandboxes,
    folders,
    sandboxSituation,
    preservation,
    definition,
    operatingCondition,
    epoch,
    workAuthorization,
    publications,
    pullRequests,
    comments,
    kept,
    ceilings,
    pollingCadence,
    nativeAnswers,
    observedIntegration,
    woken,
    applied,
    logged,
    create,
  };
}
