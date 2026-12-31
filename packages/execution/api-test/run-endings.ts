import { isDeepStrictEqual } from "node:util";
import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { RunEndings } from "../src/api/run-endings.ts";

type Concluded = Parameters<RunEndings["concluded"]>[0];
type Ended = Parameters<RunEndings["ended"]>[0];

export type RunEndingsSetup = {
  /** Again over the same records, as after a restart: the Installation is not stopping anymore. */
  open: () => Promise<RunEndings>;
  /** The Installation begins to stop. */
  stop: () => Promise<void>;
  /** A run that goes on, with that allocation: an agent worked in its sandbox, and nobody accepted anything yet. */
  run: { readonly unit: string; readonly run: string; readonly allocation: string };
  /** That run is over, and nobody said it here yet. An agent works in another one of the same unit. Answers which one: from here on, `isOver` is of it. */
  next: () => Promise<string>;
  /** Its work could not be saved, and Engineering knows it. Answers the episode. */
  openEpisode: () => Promise<string>;
  /** Whether it takes the run as over. */
  isOver: () => Promise<boolean>;
  /** The work of the run that it knows to be at risk in the sandbox: one for each time that it took it as new. Its form is of who implements it. */
  atRisk: () => Promise<readonly unknown[]>;
  /** What it came to owe, or to change, because of the end, once for each time. The same. */
  consequences: () => Promise<readonly unknown[]>;
};

const spent = { seconds: 5400, costMicroUsd: 3_200_000, unknownMessages: 1 };
const cause = { code: "sandbox-silent", text: "o ambiente não responde" };
const defect = {
  code: "preservation-failed",
  text: "um defeito da Factory impediu de guardar o progresso",
};
/** Who only gets these two does not know of the ones before. */
const headOf = ({ run: { unit, run } }: RunEndingsSetup) => ({
  unit,
  run,
  number: 7,
  at: "2026-12-30T11:00:00.000Z",
});
type Tell = (endings: RunEndings) => ReturnType<RunEndings["ended"]>;

/** The end is told, and then told again. `atRisk`: how much work stays in the sandbox after it. Answers the last answer. */
async function told(setup: RunEndingsSetup, tell: Tell, atRisk = 0) {
  const endings = await setup.open();
  assert.isFalse(await setup.isOver());
  await tell(endings);
  assert.isTrue(await setup.isOver());
  assert.lengthOf(await setup.atRisk(), atRisk);
  const consequences = [await setup.atRisk(), await setup.consequences()];
  await tell(endings);
  const next = await setup.open();
  assert.isTrue(await setup.isOver());
  await setup.stop();
  const answer = await tell(next);
  assert.deepEqual([await setup.atRisk(), await setup.consequences()], consequences);
  return answer;
}
const concludedBy =
  (setup: RunEndingsSetup, end: Concluded["end"]): Tell =>
  (endings) =>
    endings.concluded({ ...headOf(setup), end, spent });
const endedBy =
  (setup: RunEndingsSetup, retained: Ended["retained"]): Tell =>
  (endings) =>
    endings.ended({ ...headOf(setup), spent, retained });

export const runEndingsContractTests = contractTests<RunEndings, RunEndingsSetup>(
  "run-endings",
  "inverted",
  {
    concluded: {
      recorded: {
        "it is over before the answer; once more, also after a restart and in a stop, changes nothing":
          async (setup) => await told(setup, concludedBy(setup, { outcome: "complete", show: [] })),
        "with something for the team to see, and a person is needed": async (setup) => {
          const show = [
            { kind: "text", title: "Resumo", text: "Falta decidir o limite." },
            { kind: "alerts", alerts: ["O teste de carga não rodou."] },
          ] as const;
          return await told(setup, concludedBy(setup, { outcome: "needsIntervention", show }));
        },
        "in a stop": async (setup) => {
          const endings = await setup.open();
          await setup.stop();
          const answer = await concludedBy(setup, { outcome: "complete", show: [] })(endings);
          assert.isTrue(await setup.isOver());
          return answer;
        },
      },
    },
    ended: {
      recorded: {
        "it is over before the answer; once more, also after a restart and in a stop, changes nothing":
          async (setup) => await told(setup, endedBy(setup, null)),
        "the next run of the unit goes on, and only now the end of the one before comes: it does not touch it, and its own counts":
          async (setup) => {
            const endings = await setup.open();
            const run = await setup.next();
            await endedBy(setup, null)(endings);
            assert.isFalse(await setup.isOver());
            const answer = await endings.ended({ ...headOf(setup), run, spent, retained: null });
            assert.isTrue(await setup.isOver());
            return answer;
          },
        "the work stays in the sandbox, with its episode": async (setup) => {
          const { allocation } = setup.run;
          const episode = await setup.openEpisode();
          return await told(setup, endedBy(setup, { allocation, episode, cause }), 1);
        },
        "the same, and nobody knows of an episode: from now on somebody does, and of only one":
          async (setup) => {
            const { allocation } = setup.run;
            const retained = { allocation, episode: null, cause: defect };
            return await told(setup, endedBy(setup, retained), 1);
          },
        "in a stop": async (setup) => {
          const endings = await setup.open();
          await setup.stop();
          const answer = await endedBy(setup, null)(endings);
          assert.isTrue(await setup.isOver());
          return answer;
        },
      },
    },
  },
);

type Told = ({ readonly kind: "concluded" } & Concluded) | ({ readonly kind: "ended" } & Ended);
/** Throws, and records nothing, when another end comes for the same run, or the same one as something else. */
export type RunEndingsControls = {
  /** The end of each run, only once, in order. */
  readonly received: readonly Told[];
  /** How many of the next calls throw. */
  failures: number;
};

export function runEndingsStandIn(): RunEndings & RunEndingsControls {
  const received: Told[] = [];
  async function receive(event: Told) {
    if (standIn.failures > 0) {
      standIn.failures -= 1;
      throw new Error("the event was not recorded");
    }
    const last = received.find(({ run }) => run === event.run);
    if (last && !isDeepStrictEqual(last, event))
      throw new Error(`${event.run} was over with ${last.number}, and ${event.number} came`);
    if (!last) received.push(event);
    return { kind: "recorded" } as const;
  }
  const standIn: RunEndings & RunEndingsControls = {
    received,
    failures: 0,
    concluded: (event) => receive({ ...event, kind: "concluded" }),
    ended: (event) => receive({ ...event, kind: "ended" }),
  };
  return standIn;
}
