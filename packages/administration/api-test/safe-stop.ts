import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { SafeStop } from "../src/api/safe-stop.ts";

type Answer = Awaited<ReturnType<SafeStop["check"]>>;

export type SafeStopSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<SafeStop>;
  /** Begins something that a stop has to wait for. */
  begin: () => Promise<void>;
  /** What began ends. */
  end: () => Promise<void>;
  /** Something that the implementer needs and cannot read. */
  cannotRead: () => Promise<void>;
};

/** Asks twice, and once more after a restart. */
async function ask({ open }: SafeStopSetup): Promise<Answer> {
  const safeStop = await open();
  const answer = await safeStop.check();
  assert.deepEqual(await safeStop.check(), answer);
  assert.deepEqual(await (await open()).check(), answer);
  return answer;
}

export const safeStopContractTests = contractTests<SafeStop, SafeStopSetup>(
  "safe-stop",
  "inverted",
  {
    check: {
      confirmed: {
        "nothing in progress": ask,
        "what was in progress ended": async (setup) => {
          await setup.begin();
          await setup.end();
          return await ask(setup);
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

/** `answer`: what it says from now on. A promise makes it late. `asked`: how many times it was called. */
export function safeStopStandIn(): SafeStop & { answer: Answer | Promise<Answer>; asked: number } {
  return {
    answer: { kind: "confirmed" },
    asked: 0,
    async check() {
      this.asked += 1;
      return await this.answer;
    },
  };
}
