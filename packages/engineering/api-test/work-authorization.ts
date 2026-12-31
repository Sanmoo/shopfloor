import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { WorkAuthorization } from "../src/api/work-authorization.ts";

type Request = Parameters<WorkAuthorization["forRunEffect"]>[0];
type Answer = Awaited<ReturnType<WorkAuthorization["forRunEffect"]>>;

/** A Work that is authorized, and whose current run is `current`. What each function does is recorded when it answers. */
export type WorkAuthorizationSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<WorkAuthorization>;
  current: Request;
  /** What the ticket says, and each command and each agent of the Work. There is at least one. */
  foreignTexts: readonly string[];
  /** The Work is canceled. */
  cancel: () => Promise<void>;
  /** Another run takes the place of `current`. Answers it. */
  replace: () => Promise<Request>;
  /** Nobody can say whether the ticket still authorizes the Work, until `settle`. */
  doubt: () => Promise<void>;
  /** The ticket was read again, and it authorizes the Work. */
  settle: () => Promise<void>;
  /** From now on, every other module and every service throws when it is called. */
  isolate: () => void;
};

/** Checks the reason, which the team reads. */
function saysNo({ foreignTexts }: WorkAuthorizationSetup, answer: Answer): Answer {
  assert(answer.kind === "no", answer.kind);
  assert.isNotEmpty(answer.reason);
  assert.isNotEmpty(foreignTexts);
  for (const text of foreignTexts) assert.notInclude(answer.reason, text);
  return answer;
}

export const workAuthorizationContractTests = contractTests<
  WorkAuthorization,
  WorkAuthorizationSetup
>("work-authorization", "inverted", {
  forRunEffect: {
    yes: {
      "the current run of a Work, also after a restart, and nobody else is asked": async (
        setup,
      ) => {
        const authorization = await setup.open();
        setup.isolate();
        assert.equal((await authorization.forRunEffect(setup.current)).kind, "yes");
        return await (await setup.open()).forRunEffect(setup.current);
      },
      "the run that took the place of another one": async (setup) => {
        const authorization = await setup.open();
        return await authorization.forRunEffect(await setup.replace());
      },
      "it is known again that the ticket authorizes the Work": async (setup) => {
        const authorization = await setup.open();
        await setup.doubt();
        assert.equal((await authorization.forRunEffect(setup.current)).kind, "inconclusive");
        await setup.settle();
        return await authorization.forRunEffect(setup.current);
      },
    },
    no: {
      "a cancellation that was recorded holds in the next question, and after a restart": async (
        setup,
      ) => {
        const { open, current, cancel, isolate } = setup;
        const authorization = await open();
        assert.equal((await authorization.forRunEffect(current)).kind, "yes");
        await cancel();
        isolate();
        saysNo(setup, await authorization.forRunEffect(current));
        // The reason may be another one: who answers goes on with what follows from the cancellation.
        return saysNo(setup, await (await open()).forRunEffect(current));
      },
      "a run that is not the current one any more, also after a restart": async (setup) => {
        const { open, current, replace, isolate } = setup;
        const authorization = await open();
        assert.equal((await authorization.forRunEffect(current)).kind, "yes");
        await replace();
        isolate();
        saysNo(setup, await authorization.forRunEffect(current));
        return saysNo(setup, await (await open()).forRunEffect(current));
      },
    },
    inconclusive: {
      "the ticket could not be read, also after a restart": async (setup) => {
        const authorization = await setup.open();
        await setup.doubt();
        setup.isolate();
        assert.equal((await authorization.forRunEffect(setup.current)).kind, "inconclusive");
        return await (await setup.open()).forRunEffect(setup.current);
      },
    },
  },
});

/** `units`: the current run of each one, and what is answered about it. To ask about another unit throws. */
export type WorkAuthorizationControls = {
  readonly units: Map<string, { readonly run: string; readonly answer: Answer }>;
};

export function workAuthorizationStandIn(): WorkAuthorization & WorkAuthorizationControls {
  const units: WorkAuthorizationControls["units"] = new Map();
  return {
    units,
    async forRunEffect({ unit, run }) {
      const known = units.get(unit);
      if (known === undefined) throw new Error(`there was never a unit ${unit}`);
      if (known.run === run) return known.answer;
      return { kind: "no", reason: "outra execução tomou o lugar desta" };
    },
  };
}
