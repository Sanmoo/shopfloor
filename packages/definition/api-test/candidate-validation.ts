import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { CandidateValidation } from "../src/api/candidate-validation.ts";

type Request = Parameters<CandidateValidation["validate"]>[0];
type Answer = Awaited<ReturnType<CandidateValidation["validate"]>>;
/** A version that is already kept, and what it offers. */
type Candidate = Omit<Request, "deadlineAt">;

export type CandidateValidationSetup = {
  validation: CandidateValidation;
  deadlineAt: string;
  /** Moves the clock of the implementer to `deadlineAt`, and no further. */
  reachDeadline: () => Promise<void>;
  /** One that serves. */
  fits: () => Promise<Candidate>;
  /** One with two problems that the implementer has to see. */
  breaks: () => Promise<Candidate>;
  /** One about which it cannot read something. */
  cannotRead: () => Promise<Candidate>;
};

async function ask(
  { validation, deadlineAt }: CandidateValidationSetup,
  candidate: Candidate,
): Promise<Answer> {
  return await validation.validate({ ...candidate, deadlineAt });
}

export const candidateValidationContractTests = contractTests<
  CandidateValidation,
  CandidateValidationSetup
>("candidate-validation", "inverted", {
  validate: {
    compatible: {
      "a candidate that serves, and the same when it is asked again": async (setup) => {
        const candidate = await setup.fits();
        const answer = await ask(setup, candidate);
        assert.isTrue(answer.findings.every(({ severity }) => severity === "warning"));
        assert.deepEqual(await ask(setup, candidate), answer);
        return answer;
      },
    },
    incompatible: {
      "two problems are two findings, each one with its place": async (setup) => {
        const answer = await ask(setup, await setup.breaks());
        const errors = answer.findings.filter(({ severity }) => severity === "error");
        assert.lengthOf(errors, 2);
        assert.lengthOf(new Set(errors.map(({ path }) => path)), 2);
        return answer;
      },
    },
    inconclusive: {
      "says by the deadline what it could not read": async (setup) => {
        const asking = ask(setup, await setup.cannotRead());
        await setup.reachDeadline();
        const answer = await asking;
        const severities = answer.findings.map(({ severity }) => severity);
        assert.notInclude(severities, "error");
        const unread = answer.findings.filter(({ code }) => code === "not-read");
        assert.isNotEmpty(unread);
        assert.isTrue(unread.every(({ severity }) => severity === "inconclusive"));
        return answer;
      },
    },
  },
});

/** `answerTo`: what it says from now on of each candidate, and when. `requests`: what it was asked. */
export function candidateValidationStandIn(): CandidateValidation & {
  answerTo: (request: Request) => Answer | Promise<Answer>;
  readonly requests: Request[];
} {
  return {
    answerTo: () => ({ kind: "compatible", findings: [] }),
    requests: [],
    async validate(request) {
      this.requests.push(request);
      return await this.answerTo(request);
    },
  };
}
