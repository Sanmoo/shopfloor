import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { AdvanceAuthorization } from "../api/advance-authorization.ts";
import { delayOf, delays } from "../domain/delays.ts";
import type { Over, Pass } from "./pass.ts";

export type Authorize = (pass: Pass) => Promise<Over | null>;

/** Whether it may go on, from what is recorded and from who answers for the Work and for the Installation. */
export const createAuthorize =
  ({
    advanceAuthorization: { steering },
    operatingCondition,
  }: {
    readonly advanceAuthorization: { readonly steering: AdvanceAuthorization };
    readonly operatingCondition: OperatingCondition;
  }): Authorize =>
  async ({ id, run, ask, wait }) => {
    const { request } = run();
    const answer = await ask(() => steering.check({ unit: request.unit, run: id }));
    switch (answer.kind) {
      case "no":
        return wait(delayOf("authorization-denied", answer.reason));
      case "inconclusive":
        return wait(delays.authorization);
      case "yes": {
        const condition = await ask(() => operatingCondition.check({ act: "start" }));
        return condition.kind === "withheld" ? wait(delays.stopping) : null;
      }
    }
  };
