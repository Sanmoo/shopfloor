import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type {
  ConfigurationValidation,
  ValidatedConfiguration,
} from "../src/api/configuration-validation.ts";

type Request = Parameters<ConfigurationValidation["validate"]>[0];
type Answer = Awaited<ReturnType<ConfigurationValidation["validate"]>>;

export type ConfigurationValidationSetup = {
  validation: ConfigurationValidation;
  /** The one of the stand-in of `configuration-hold`. */
  whileUnchanged: <T>(work: () => Promise<T>) => Promise<{ readonly result: T }>;
  /** What is in force, and a candidate that breaks no rule of the implementer. */
  fits: () => Promise<{ candidate: ValidatedConfiguration; current: ValidatedConfiguration }>;
  /** A candidate that breaks one of its rules. */
  breaks: () => Promise<Request>;
  /** Something that the implementer needs and cannot read. */
  cannotRead: () => Promise<Request>;
};

/** Inside, as `apply` asks, and once more. */
async function ask(setup: ConfigurationValidationSetup, request: Request): Promise<Answer> {
  const { validation, whileUnchanged } = setup;
  const { result } = await whileUnchanged(() => validation.validate(request));
  assert.deepEqual(await validation.validate(request), result);
  return result;
}

export const configurationValidationContractTests = contractTests<
  ConfigurationValidation,
  ConfigurationValidationSetup
>("configuration-validation", "inverted", {
  validate: {
    compatible: {
      "the first Configuration": async (setup) =>
        await ask(setup, { ...(await setup.fits()), current: null }),
      "a change that breaks nothing": async (setup) => await ask(setup, await setup.fits()),
    },
    incompatible: {
      "says who is affected, and how to fix it": async (setup) => {
        const answer = await ask(setup, await setup.breaks());
        assert(answer.kind === "incompatible");
        assert.isNotEmpty(answer.problems);
        for (const { fix, affected } of answer.problems) {
          assert.isNotEmpty(fix);
          assert.isNotEmpty(affected);
        }
        return answer;
      },
    },
    inconclusive: {
      "says the reason": async (setup) => {
        const answer = await ask(setup, await setup.cannotRead());
        assert(answer.kind === "inconclusive");
        assert.isNotEmpty(answer.reason);
        return answer;
      },
    },
  },
});

/** `answer`: what it says from now on. A promise makes it late. `requests`: what it was asked. */
export function configurationValidationStandIn(): ConfigurationValidation & {
  answer: Answer | Promise<Answer>;
  readonly requests: Request[];
} {
  return {
    answer: { kind: "compatible" },
    requests: [],
    async validate(request) {
      this.requests.push(request);
      return await this.answer;
    },
  };
}
