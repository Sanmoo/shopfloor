import type { ExecutionFailures } from "../api/execution-failures.ts";
import { isOverdue } from "../domain/cessation.ts";
import type { RunRepository, Supervisors } from "./ports.ts";
import { unprovenOf } from "./unproven.ts";

type Listed = Awaited<ReturnType<ExecutionFailures["list"]>>;

const texts = {
  process:
    "Um processo de agente não comprovou a parada. Encerre o processo na máquina, ou reinicie a máquina. Depois, deixe o Controlador rodando: é ele que confere.",
  tool: "Uma ferramenta da Factory não respondeu no prazo. Reinicie o Controlador.",
};

export const createExecutionFailures = ({
  runs,
  supervisors,
  failures,
  now,
}: {
  readonly runs: RunRepository;
  readonly supervisors: Supervisors;
  /** The ones of the loop. */
  readonly failures: () => Listed["failures"];
  readonly now: () => string;
}): ExecutionFailures => ({
  list: async () => ({
    kind: "read",
    failures: failures(),
    unconfirmed: runs.acting().flatMap((found) => {
      if ("damaged" in found) return [];
      const { request, invocations } = found.run;
      return invocations.flatMap((each) => {
        const unproven = unprovenOf(supervisors, each);
        if (!unproven || !isOverdue(each, now())) return [];
        const { id: invocation, end } = each;
        return [{ invocation, unit: request.unit, since: end!.at, text: texts[unproven] }];
      });
    }),
    unreadable: runs.damaged(),
  }),
});
