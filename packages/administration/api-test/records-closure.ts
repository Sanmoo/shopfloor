import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { RecordsClosure } from "../src/api/records-closure.ts";

type Answer = Awaited<ReturnType<RecordsClosure["check"]>>;

export type RecordsClosureSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<RecordsClosure>;
  /** Begins something that has to end before the records are closed. */
  begin: () => Promise<void>;
  /** What began ends. */
  end: () => Promise<void>;
  /** A unit ends with commits that were never published. Answers its name. null: the implementer knows no commits. */
  leaveUnpublished: (() => Promise<string>) | null;
  /** Something that the implementer needs and cannot read. */
  cannotRead: () => Promise<void>;
};

/** Asks twice, and once more after a restart. */
async function ask({ open }: RecordsClosureSetup): Promise<Answer> {
  const closure = await open();
  const answer = await closure.check();
  assert.deepEqual(await closure.check(), answer);
  assert.deepEqual(await (await open()).check(), answer);
  return answer;
}

export const recordsClosureContractTests = contractTests<RecordsClosure, RecordsClosureSetup>(
  "records-closure",
  "inverted",
  {
    check: {
      "nothing-pending": {
        "new records": async (setup) => {
          const answer = await ask(setup);
          assert.deepEqual(answer, { kind: "nothing-pending", unpublished: [] });
          return answer;
        },
        "what was in progress ended": async (setup) => {
          await setup.begin();
          await setup.end();
          return await ask(setup);
        },
        "says which units have commits that were never published": async (setup) => {
          const unit = await setup.leaveUnpublished?.();
          const answer = await ask(setup);
          const unpublished = unit === undefined ? [] : [unit];
          assert.deepEqual(answer, { kind: "nothing-pending", unpublished });
          return answer;
        },
      },
      pending: {
        "says what is in progress, and what the team can do": async (setup) => {
          await setup.begin();
          const answer = await ask(setup);
          assert(answer.kind === "pending");
          assert.isNotEmpty(answer.items);
          for (const { subject, cause, action } of answer.items) {
            assert.isNotEmpty(subject);
            assert.isNotEmpty(cause);
            assert.isNotEmpty(action);
          }
          return answer;
        },
      },
      inconclusive: {
        "says the reason": async (setup) => {
          await setup.cannotRead();
          const answer = await ask(setup);
          assert(answer.kind === "inconclusive");
          assert.isNotEmpty(answer.reason);
          return answer;
        },
      },
    },
  },
);

/** `answer`: what it says from now on. A promise makes it late. */
export function recordsClosureStandIn(): RecordsClosure & { answer: Answer | Promise<Answer> } {
  return {
    answer: { kind: "nothing-pending", unpublished: [] },
    async check() {
      return await this.answer;
    },
  };
}
