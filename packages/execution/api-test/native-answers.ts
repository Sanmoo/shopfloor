import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { NativeAnswers } from "../src/api/native-answers.ts";
import type { PublishAnswer } from "../src/api/publish-activity.ts";
import type { ActivityRef } from "../src/api/types.ts";

type Published = Parameters<NativeAnswers["published"]>[0];

export type NativeAnswersSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<NativeAnswers>;
  /** It was asked for, and nobody answered yet. */
  activity: ActivityRef;
  /** The requester interrupts the run. */
  interrupt: () => Promise<void>;
  /** The Installation begins to stop. */
  stop: () => Promise<void>;
  /** The run is final. */
  finish: () => Promise<void>;
  /** The newest answer about the activity. null: there is none. */
  recorded: () => Promise<PublishAnswer | null>;
};

const uncertain: PublishAnswer = { number: 2, kind: "uncertain" };
const done: PublishAnswer = {
  number: 3,
  kind: "done",
  branch: "factory/42-9f3a1c2e",
  tip: "c2",
  pullRequest: { number: 7, url: "https://github.com/acme/shop/pull/7" },
};

export const nativeAnswersContractTests = contractTests<NativeAnswers, NativeAnswersSetup>(
  "native-answers",
  "provided",
  {
    published: {
      noted: {
        "a newer one takes the place of the last, also after a restart": async (setup) => {
          const { activity, recorded } = setup;
          await (await setup.open()).published({ ...activity, answer: uncertain });
          assert.deepEqual(await recorded(), uncertain);
          const answers = await setup.open();
          assert.deepEqual(await recorded(), uncertain);
          const noted = await answers.published({ ...activity, answer: done });
          assert.deepEqual(await recorded(), done);
          return noted;
        },
        "the same one again, and an older one: nothing changes": async (setup) => {
          const { activity, recorded } = setup;
          const answers = await setup.open();
          await answers.published({ ...activity, answer: done });
          await answers.published({ ...activity, answer: done });
          await answers.published({ ...activity, answer: uncertain });
          const other = { kind: "uncertain", number: done.number } as const;
          const noted = await answers.published({ ...activity, answer: other });
          assert.deepEqual(await recorded(), done);
          return noted;
        },
        "the run is interrupted, and the Installation stops: it is recorded all the same": async (
          setup,
        ) => {
          const answers = await setup.open();
          await setup.interrupt();
          await answers.published({ ...setup.activity, answer: uncertain });
          assert.deepEqual(await setup.recorded(), uncertain);
          await setup.stop();
          const noted = await answers.published({ ...setup.activity, answer: done });
          assert.deepEqual(await setup.recorded(), done);
          return noted;
        },
        "the run is final: it is ignored": async (setup) => {
          const answers = await setup.open();
          await answers.published({ ...setup.activity, answer: uncertain });
          await setup.finish();
          const noted = await answers.published({ ...setup.activity, answer: done });
          assert.deepEqual(await setup.recorded(), uncertain);
          return noted;
        },
      },
    },
  },
);

export type NativeAnswersControls = {
  /** Each answer that counted, in order. */
  readonly noted: readonly Published[];
  /** The runs that are over. */
  readonly final: Set<string>;
};

export function nativeAnswersStandIn(): NativeAnswers & NativeAnswersControls {
  const noted: Published[] = [];
  const final = new Set<string>();
  return {
    noted,
    final,
    async published(change) {
      const { unit, run, position, answer } = change;
      const last = noted.findLast(
        (each) => each.unit === unit && each.run === run && each.position === position,
      );
      if (!final.has(run) && answer.number > (last?.answer.number ?? 0)) noted.push(change);
      return { kind: "noted" };
    },
  };
}
