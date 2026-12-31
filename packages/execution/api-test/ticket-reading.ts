import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { TicketReading } from "../src/api/ticket-reading.ts";
import type { ActivityRef, ToolAnswer } from "../src/api/types.ts";

type Request = Parameters<TicketReading["read"]>[0];

export type TicketReadingSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<TicketReading>;
  /** An agent works in it now. */
  activity: ActivityRef;
  /** The item that the agent may read has this text from now on. Answers its reference. */
  write: (text: string) => Promise<string>;
  /** From now on the tracker never answers. */
  silence: () => Promise<void>;
  /** The time passes. */
  pass: (seconds: number) => Promise<void>;
  /** How many questions to the tracker the activity has spent. */
  spent: () => Promise<number>;
};

export const ticketReadingContractTests = contractTests<TicketReading, TicketReadingSetup>(
  "ticket-reading",
  "inverted",
  {
    read: {
      answered: {
        "the item, and what is left of it from another place on": async (setup) => {
          const reference = await setup.write("The button is blue.");
          const reading = await setup.open();
          const first = { ...setup.activity, call: "i1/1", reference, offset: 0 };
          const answer = await reading.read(first);
          assert.include(answer.text, "The button is blue.");
          const next = await reading.read({ ...first, call: "i1/2", offset: 1 });
          assert.equal(next.kind, "answered");
          assert.notEqual(next.text, answer.text);
          return answer;
        },
        "the same `call`, also after a restart: the same answer, and it counts once": async (
          setup,
        ) => {
          const reference = await setup.write("The button is blue.");
          const request = { ...setup.activity, call: "i1/1", reference, offset: 0 };
          const answer = await (await setup.open()).read(request);
          const spent = await setup.spent();
          await setup.write("The button is red.");
          const again = await (await setup.open()).read(request);
          assert.deepEqual(again, answer);
          assert.equal(await setup.spent(), spent);
          return again;
        },
      },
      "tool-error": {
        "a reference that is not one": async ({ open, activity }) => {
          const request = { ...activity, call: "i1/1", reference: "the button", offset: 0 };
          const answer = await (await open()).read(request);
          assert.isNotEmpty(answer.text);
          return answer;
        },
        "the tracker does not answer: it says so in 5 minutes": async (setup) => {
          const reference = await setup.write("The button is blue.");
          await setup.silence();
          const request = { ...setup.activity, call: "i1/1", reference, offset: 0 };
          const answer = (await setup.open()).read(request);
          await setup.pass(5 * 60);
          return await answer;
        },
      },
    },
  },
);

/** `items`: the text of each one, by its reference. `isSilent`: the tracker does not answer. `asked`: every request, also a repeated one. */
export function ticketReadingStandIn(): TicketReading & {
  readonly items: Map<string, string>;
  isSilent: boolean;
  readonly asked: Request[];
  /** By the call that asked: each one was one question to the tracker. */
  readonly answers: Map<string, ToolAnswer>;
} {
  return {
    items: new Map(),
    isSilent: false,
    asked: [],
    answers: new Map(),
    async read(request) {
      this.asked.push(request);
      const { call, reference, offset } = request;
      const text = this.isSilent ? undefined : this.items.get(reference);
      const problem = this.isSilent
        ? "unavailable: the tracker could not be read now. Go on, and try again later."
        : `not-found: ${reference} does not exist, or the factory cannot see it.`;
      const answer: ToolAnswer = this.answers.get(call) ?? {
        kind: text === undefined ? "tool-error" : "answered",
        text: text?.slice(offset) ?? problem,
      };
      this.answers.set(call, answer);
      return answer;
    },
  };
}
