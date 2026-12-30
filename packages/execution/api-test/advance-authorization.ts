import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { AdvanceAuthorization } from "../src/api/advance-authorization.ts";

type Request = Parameters<AdvanceAuthorization["check"]>[0];
type Answer = Awaited<ReturnType<AdvanceAuthorization["check"]>>;

/** A unit whose current run may go on. What each function does is recorded when it answers. */
export type AdvanceAuthorizationSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<AdvanceAuthorization>;
  current: Request;
  /** The unit is not authorized any more. */
  withdraw: () => Promise<void>;
  /** Nobody can say whether the unit is authorized. */
  doubt: () => Promise<void>;
  /** From now on, every other module and every service throws when it is called. */
  isolate: () => void;
};

const saysNo = (answer: Answer): Answer => {
  assert(answer.kind === "no", answer.kind);
  assert.isNotEmpty(answer.reason.code);
  assert.isNotEmpty(answer.reason.text);
  return answer;
};

export const advanceAuthorizationContractTests = contractTests<
  AdvanceAuthorization,
  AdvanceAuthorizationSetup
>("advance-authorization", "inverted", {
  check: {
    yes: {
      "nothing holds it, also after a restart, and nobody else is asked": async (setup) => {
        const authorization = await setup.open();
        setup.isolate();
        assert.equal((await authorization.check(setup.current)).kind, "yes");
        return await (await setup.open()).check(setup.current);
      },
    },
    no: {
      "a withdrawal that was recorded holds in the next question, and after a restart": async (
        setup,
      ) => {
        const { open, current, withdraw, isolate } = setup;
        const authorization = await open();
        assert.equal((await authorization.check(current)).kind, "yes");
        await withdraw();
        isolate();
        saysNo(await authorization.check(current));
        // The reason may be another one: who answers goes on with what follows from the withdrawal.
        return saysNo(await (await open()).check(current));
      },
      "a run that is not the current one of the unit": async ({ open, current }) => {
        const other = "00000000-0000-4000-8000-000000000000";
        return saysNo(await (await open()).check({ ...current, run: other }));
      },
    },
    inconclusive: {
      "it is not known whether it is authorized, also after a restart": async (setup) => {
        const authorization = await setup.open();
        await setup.doubt();
        setup.isolate();
        assert.equal((await authorization.check(setup.current)).kind, "inconclusive");
        return await (await setup.open()).check(setup.current);
      },
    },
  },
});

/** `units`: the current run of each one, and what is answered about it. To ask about another unit throws. */
export type AdvanceAuthorizationControls = {
  readonly units: Map<string, { readonly run: string; readonly answer: Answer }>;
};

export function advanceAuthorizationStandIn(): AdvanceAuthorization & AdvanceAuthorizationControls {
  const units: AdvanceAuthorizationControls["units"] = new Map();
  return {
    units,
    async check({ unit, run }) {
      const known = units.get(unit);
      if (known === undefined) throw new Error(`there was never a unit ${unit}`);
      if (known.run === run) return known.answer;
      const text = "outra execução tomou o lugar desta";
      return { kind: "no", reason: { code: "run-replaced", text } };
    },
  };
}
