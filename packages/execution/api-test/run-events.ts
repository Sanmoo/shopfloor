import { isDeepStrictEqual } from "node:util";
import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { EventHead, RunEvents } from "../src/api/run-events.ts";
import type { Fact, Stop, StopCause, StopCode } from "../src/api/types.ts";

const nothingElse = { attempts: null, spent: null, limits: null, profiles: [], details: null };
const used = { used: 3, limit: 3 };
const spent = { seconds: 5400, costMicroUsd: 3_200_000, unknownMessages: 0 };
const limits = { minutes: 90, costMicroUsd: 12_500_000 };
const ofPublication = (code: string, text: string): Pick<StopCause, "fact" | "details"> => ({
  fact: { code, text },
  details: { kind: "native", operation: "publish", details: null },
});

/** One of each cause, as Execution says it, with everything that may come with it. */
const sampleCauses = {
  "attempts-exhausted": {
    fact: { code: "sandbox-vanished", text: "O ambiente sumiu." },
    acts: ["grantAttempt"],
    attempts: used,
  },
  failed: {
    fact: { code: "request-refused", text: "O pedido ao modelo foi recusado." },
    acts: ["grantAttempt"],
    attempts: { used: 1, limit: 3 },
  },
  "output-invalid": {
    fact: { code: "nothing-delivered", text: "O agente terminou sem entregar o resultado." },
    acts: ["grantAttempt"],
    attempts: { used: 1, limit: 3 },
  },
  "preparation-blocked": {
    fact: { code: "image-refused", text: "A imagem do ambiente foi recusada." },
    acts: ["checkAgain"],
    details: { kind: "build", output: "RUN npm ci: exit 1", minutes: null },
  },
  "process-unreadable": {
    fact: {
      code: "definition-unreadable",
      text: "a cópia guardada da Definição deste Trabalho está estragada",
    },
    acts: ["checkAgain"],
  },
  "queue-exhausted": {
    fact: { code: "no-model-answered", text: "Nenhum modelo da fila respondeu." },
    acts: ["restartQueue"],
    profiles: [
      {
        model: "claude-opus-5",
        reason: { code: "transient", text: "sobrecarregado ou sem resposta" },
      },
    ],
  },
  "access-blocked": {
    fact: { code: "not-provisioned", text: "A credencial não está configurada." },
    acts: ["checkAgain"],
    details: { kind: "resource", type: "mcp-server", name: "logs" },
  },
  "time-exhausted": {
    fact: { code: "time-exhausted", text: "O tempo da atividade acabou." },
    acts: ["setLimit", "proceed"],
    spent,
    limits,
  },
  "cost-exhausted": {
    fact: { code: "cost-exhausted", text: "O custo da atividade chegou ao limite." },
    acts: ["setLimit", "proceed"],
    spent,
    limits,
  },
  "reserve-exhausted": {
    fact: { code: "reserve-exhausted", text: "O limite total desta execução acabou." },
    acts: ["proceed"],
    spent,
    limits,
  },
  "not-preserved": {
    fact: { code: "sandbox-silent", text: "o ambiente não responde" },
    acts: ["checkAgain", "continueFromSafePoint"],
    details: {
      kind: "risk",
      risk: {
        episode: "0b0c2f8e-6d2b-4d0c-9a35-0f5a1f1c2d3e",
        cause: { code: "sandbox-silent", text: "o ambiente não responde" },
        safePoint: "4f1c2a9",
        atRisk: [{ code: "uncommitted", text: "3 arquivos sem commit" }],
        dataMissing: false,
      },
    },
  },
  "native-held": {
    ...ofPublication("branch-name-taken", "já existe uma referência com o nome da branch"),
    acts: ["checkAgain"],
  },
  "native-refused": {
    ...ofPublication("provider-refused", "o GitHub recusou o envio"),
    acts: ["grantAttempt"],
    attempts: { used: 1, limit: 3 },
  },
  "native-unresolved": {
    ...ofPublication("no-answer", "o GitHub não respondeu a tempo"),
    acts: [],
  },
  "internal-failure": {
    fact: { code: "operation-failed", text: "Um defeito da Factory impediu esta etapa." },
    acts: ["checkAgain"],
    details: { kind: "operation", operation: "run-activity", times: 6 },
  },
  "condition-without-value": {
    fact: {
      code: "condition-without-value",
      text: "Uma condição do processo ficou sem valor.",
    },
    acts: [],
  },
} as const satisfies Readonly<
  Record<StopCode, { readonly fact: Fact; readonly acts: StopCause["acts"] } & Partial<StopCause>>
>;
const stopCodes = Object.keys(sampleCauses) as readonly StopCode[];
/** The ones of the whole run, and the ones of a publication. */
const ofRun: readonly StopCode[] = ["process-unreadable", "reserve-exhausted"];
const stepOf = (code: StopCode) =>
  code.startsWith("native-")
    ? { position: "1/otherwise/0", step: "publish" }
    : { position: "0", step: "build" };

/** A stop of that cause, as Execution opens it. The identity is the same for the same cause. */
export const sampleStop = (code: StopCode): Stop => ({
  stop: `5a1e0c4d-0000-4000-8000-${String(stopCodes.indexOf(code)).padStart(12, "0")}`,
  openedAt: "2026-12-30T10:00:00.000Z",
  ...(ofRun.includes(code) ? { position: null, step: null } : stepOf(code)),
  causes: [{ ...nothingElse, code, ...sampleCauses[code] }],
});

/** `need`: the last one that it was told of. `released`: each allocation that it came to have to end, once for each time that it did. */
export type KnownOfRun = {
  readonly stops: readonly Stop[];
  readonly need: string | null;
  readonly released: readonly string[];
};
export type RunEventsSetup = {
  /** Again over the same records, as after a restart: the Installation is not stopping anymore. */
  open: () => Promise<RunEvents>;
  /** The Installation begins to stop. */
  stop: () => Promise<void>;
  /** A run that goes on, with that allocation. No event of it was told yet. */
  run: { readonly unit: string; readonly run: string; readonly allocation: string };
  /** That run is over, and another one of the same unit goes on. No event of it was told yet. Answers which one: from here on, `known` is of it. */
  next: () => Promise<string>;
  /** What is recorded of that run now. */
  known: () => Promise<KnownOfRun>;
  /** Everything else that it came to owe to anybody because of the events, once for each time. Its form is of who implements it. */
  owed: () => Promise<readonly unknown[]>;
};

type Tell = (events: RunEvents, head: EventHead) => ReturnType<RunEvents["stopOpened"]>;
const headOf = ({ run: { unit, run } }: RunEventsSetup, number: number): EventHead => ({
  unit,
  run,
  number,
  at: "2026-12-30T10:00:01.000Z",
});
const everything = async (setup: RunEventsSetup) => [await setup.known(), await setup.owed()];

/** `before`: the event that this one comes after. */
const repeated = (tell: (setup: RunEventsSetup) => Tell, before?: Tell) => ({
  "once more, also after a restart and in a stop, changes nothing": async (
    setup: RunEventsSetup,
  ) => {
    const events = await setup.open();
    if (before) await before(events, headOf(setup, 1));
    const again = tell(setup);
    const head = headOf(setup, 2);
    await again(events, head);
    const known = await everything(setup);
    await again(events, head);
    assert.deepEqual(await everything(setup), known);
    const next = await setup.open();
    await setup.stop();
    const answer = await again(next, head);
    assert.deepEqual(await everything(setup), known);
    return answer;
  },
});

const [atRisk, noAttempt] = [sampleStop("not-preserved"), sampleStop("attempts-exhausted")];
const opened =
  (stop: Stop): Tell =>
  (events, head) =>
    events.stopOpened({ ...head, stop });

export const runEventsContractTests = contractTests<RunEvents, RunEventsSetup>(
  "run-events",
  "inverted",
  {
    stopOpened: {
      recorded: {
        "one of each cause: all that it says is recorded before the answer, and stays after a restart":
          async (setup) => {
            const events = await setup.open();
            const stops = stopCodes.map(sampleStop);
            for (const [index, stop] of stops.entries()) {
              await opened(stop)(events, headOf(setup, index + 1));
              assert.deepEqual((await setup.known()).stops, stops.slice(0, index + 1));
            }
            await setup.open();
            assert.deepEqual((await setup.known()).stops, stops);
            return { kind: "recorded" };
          },
        "one that is known, with other causes: it takes the place of the one before": async (
          setup,
        ) => {
          const events = await setup.open();
          await opened(noAttempt)(events, headOf(setup, 1));
          await opened(atRisk)(events, headOf(setup, 2));
          for (const [index, causes] of [
            [...atRisk.causes, ...noAttempt.causes],
            noAttempt.causes,
          ].entries()) {
            const stop = { ...atRisk, causes };
            await opened(stop)(events, headOf(setup, index + 3));
            const { stops } = await setup.known();
            assert.deepEqual(new Set(stops), new Set([noAttempt, stop]));
          }
          return { kind: "recorded" };
        },
        "of the next run of the unit: its numbers begin again, and the ones of before do not touch it":
          async (setup) => {
            const events = await setup.open();
            const before = headOf(setup, 1);
            await opened(noAttempt)(events, before);
            const head = { ...before, run: await setup.next() };
            const answer = await opened(atRisk)(events, head);
            assert.deepEqual((await setup.known()).stops, [atRisk]);
            await opened(noAttempt)(events, before);
            assert.deepEqual((await setup.known()).stops, [atRisk]);
            return answer;
          },
        "in a stop": async (setup) => {
          const events = await setup.open();
          await setup.stop();
          const answer = await opened(atRisk)(events, headOf(setup, 1));
          assert.deepEqual((await setup.known()).stops, [atRisk]);
          return answer;
        },
        ...repeated(() => opened(atRisk), opened(noAttempt)),
      },
    },
    stopResolved: {
      recorded: {
        "it goes out, and the other one stays, also after a restart": async (setup) => {
          const events = await setup.open();
          await opened(noAttempt)(events, headOf(setup, 1));
          await opened(atRisk)(events, headOf(setup, 2));
          const { stop } = noAttempt;
          const answer = await events.stopResolved({ ...headOf(setup, 3), stop });
          assert.deepEqual((await setup.known()).stops, [atRisk]);
          await setup.open();
          assert.deepEqual((await setup.known()).stops, [atRisk]);
          return answer;
        },
        ...repeated(
          () => (events, head) => events.stopResolved({ ...head, stop: atRisk.stop }),
          opened(atRisk),
        ),
      },
    },
    environmentNeeded: {
      recorded: {
        "after the last one was released: the new need is recorded before the answer, and stays after a restart":
          async (setup) => {
            const { allocation } = setup.run;
            const events = await setup.open();
            await events.environmentReleased({ ...headOf(setup, 1), allocation });
            const answer = await events.environmentNeeded({ ...headOf(setup, 2), need: "need-1" });
            assert.equal((await setup.known()).need, "need-1");
            await setup.open();
            assert.equal((await setup.known()).need, "need-1");
            return answer;
          },
        ...repeated(
          () => (events, head) => events.environmentNeeded({ ...head, need: "need-1" }),
          opened(atRisk),
        ),
      },
    },
    environmentReleased: {
      recorded: {
        "its end is owed before the answer, and stays so after a restart; also in a stop": async (
          setup,
        ) => {
          const { allocation } = setup.run;
          const events = await setup.open();
          await setup.stop();
          assert.deepEqual((await setup.known()).released, []);
          const answer = await events.environmentReleased({ ...headOf(setup, 1), allocation });
          assert.deepEqual((await setup.known()).released, [allocation]);
          await setup.open();
          assert.deepEqual((await setup.known()).released, [allocation]);
          return answer;
        },
        ...repeated(
          ({ run: { allocation } }) =>
            (events, head) =>
              events.environmentReleased({ ...head, allocation }),
          opened(atRisk),
        ),
      },
    },
  },
);

type Told = EventHead &
  (
    | { readonly kind: "stopOpened"; readonly stop: Stop }
    | { readonly kind: "stopResolved"; readonly stop: string }
    | { readonly kind: "environmentNeeded"; readonly need: string }
    | { readonly kind: "environmentReleased"; readonly allocation: string }
  );
/** Throws, and records nothing, when a number goes back, is skipped, or comes again with something else, and at the end of a stop that never opened. */
export type RunEventsControls = {
  /** Each event, only once, in order. */
  readonly received: readonly Told[];
  /** How many of the next calls throw. */
  failures: number;
  /** What follows from the events of a run. */
  known: (run: string) => KnownOfRun;
};

export function runEventsStandIn(): RunEvents & RunEventsControls {
  const received: Told[] = [];
  async function receive(event: Told) {
    if (standIn.failures > 0) {
      standIn.failures -= 1;
      throw new Error("the event was not recorded");
    }
    const last = received.findLast(({ run }) => run === event.run);
    if (last?.number === event.number) {
      if (!isDeepStrictEqual(last, event))
        throw new Error(`the event ${event.number} of ${event.run} came again as something else`);
      return { kind: "recorded" } as const;
    }
    const next = (last?.number ?? 0) + 1;
    if (event.number !== next)
      throw new Error(`the event ${event.number} of ${event.run} came instead of ${next}`);
    const { stops } = standIn.known(event.run);
    if (event.kind === "stopResolved" && stops.every(({ stop }) => stop !== event.stop))
      throw new Error(`the stop ${event.stop} of ${event.run} is over, and it never opened`);
    received.push(event);
    return { kind: "recorded" } as const;
  }
  const standIn: RunEvents & RunEventsControls = {
    received,
    failures: 0,
    known(run) {
      const stops = new Map<string, Stop>();
      let need: string | null = null;
      const released: string[] = [];
      for (const event of received.filter((each) => each.run === run))
        if (event.kind === "stopOpened") stops.set(event.stop.stop, event.stop);
        else if (event.kind === "stopResolved") stops.delete(event.stop);
        else if (event.kind === "environmentNeeded") need = event.need;
        else released.push(event.allocation);
      return { stops: [...stops.values()], need, released };
    },
    stopOpened: (event) => receive({ ...event, kind: "stopOpened" }),
    stopResolved: (event) => receive({ ...event, kind: "stopResolved" }),
    environmentNeeded: (event) => receive({ ...event, kind: "environmentNeeded" }),
    environmentReleased: (event) => receive({ ...event, kind: "environmentReleased" }),
  };
  return standIn;
}
