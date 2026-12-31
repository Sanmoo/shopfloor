import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ChangeTools } from "../src/api/change-tools.ts";
import type { ActivityRef, ToolAnswer } from "../src/api/types.ts";

type Request = Parameters<ChangeTools["requestPreservation"]>[0];

export type ChangeToolsSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<ChangeTools>;
  /** An agent works in it now, in `sandbox`. */
  activity: ActivityRef;
  sandbox: string;
  /** The agent makes one more commit there. */
  commit: () => Promise<void>;
  /** From now on the sandbox does not answer. */
  silence: () => Promise<void>;
  /** The time passes. */
  pass: (seconds: number) => Promise<void>;
  /** How many of the commits are safe out of the sandbox. */
  saved: () => Promise<number>;
};

export const changeToolsContractTests = contractTests<ChangeTools, ChangeToolsSetup>(
  "change-tools",
  "inverted",
  {
    requestPreservation: {
      answered: {
        "the commits made until now are safe": async (setup) => {
          const { activity, sandbox, commit, saved } = setup;
          const tools = await setup.open();
          await commit();
          const answer = await tools.requestPreservation({ ...activity, sandbox, call: "i1/1" });
          assert.equal(await saved(), 1);
          await commit();
          await commit();
          await tools.requestPreservation({ ...activity, sandbox, call: "i1/2" });
          assert.equal(await saved(), 3);
          return answer;
        },
        "the same `call`, also after a restart: the same answer, and it saves once": async (
          setup,
        ) => {
          const request = { ...setup.activity, sandbox: setup.sandbox, call: "i1/1" };
          await setup.commit();
          const answer = await (await setup.open()).requestPreservation(request);
          await setup.commit();
          const again = await (await setup.open()).requestPreservation(request);
          assert.deepEqual(again, answer);
          assert.equal(await setup.saved(), 1);
          return again;
        },
      },
      "tool-error": {
        "the sandbox does not answer: it says so in 5 minutes": async (setup) => {
          const { activity, sandbox, commit, saved } = setup;
          await commit();
          await setup.silence();
          const tools = await setup.open();
          const answer = tools.requestPreservation({ ...activity, sandbox, call: "i1/1" });
          await setup.pass(5 * 60);
          assert.equal(await saved(), 0);
          return await answer;
        },
      },
    },
  },
);

/** `commits`: how many the agent made, and `saved`, how many of them are safe. `isSilent`: the sandbox does not answer. `asked`: every request, also a repeated one. */
export function changeToolsStandIn(): ChangeTools & {
  commits: number;
  saved: number;
  isSilent: boolean;
  readonly asked: Request[];
  readonly answers: Map<string, ToolAnswer>;
} {
  return {
    commits: 0,
    saved: 0,
    isSilent: false,
    asked: [],
    answers: new Map(),
    async requestPreservation(request) {
      this.asked.push(request);
      const known = this.answers.get(request.call);
      if (known) return known;
      const text =
        this.saved === this.commits
          ? "There is nothing new to save."
          : `Saved up to commit ${this.commits}.`;
      if (!this.isSilent) this.saved = this.commits;
      const answer: ToolAnswer = this.isSilent
        ? {
            kind: "tool-error",
            text: "Your commits could not be saved now. Go on, and try again later.",
          }
        : { kind: "answered", text };
      this.answers.set(request.call, answer);
      return answer;
    },
  };
}
