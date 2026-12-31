import type { Act, OperatingCondition } from "@factory/administration/api/operating-condition";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { DefinitionVersion } from "@factory/definition/api/types";
import type { ActAnswer, ActOn, StopActs } from "../api/stop-acts.ts";
import type { Stop, Withheld } from "../api/types.ts";
import type { Run } from "../domain/run.ts";
import {
  actOn,
  checkAgain,
  continueFromSafePoint,
  type Decided,
  grantAttempt,
  proceed,
  restartQueue,
  setLimit,
} from "../domain/stop-acts.ts";
import type { Moment } from "../domain/stops.ts";
import { operationNames } from "./defects.ts";
import type { RunRecord, RunRepository } from "./ports.ts";
import { objectOfOccurrence } from "./work.ts";

type Decide<Extra> = (
  run: Run,
  open: Stop,
) => Decided<Extra> & { readonly records?: readonly RunRecord[] };

/** What the team asks about a stop. Nothing begins here: what an act takes out of the way, the loop takes forward by the rules of always. */
export function createStopActs({
  runs,
  operatingCondition,
  definitionContent,
  moment,
  wake,
}: {
  readonly runs: RunRepository;
  readonly operatingCondition: OperatingCondition;
  readonly definitionContent: DefinitionContent;
  readonly moment: () => Moment;
  /** The loop has something new to do. */
  readonly wake: () => void;
}): StopActs {
  const isWithheld = async (act: Act) =>
    (await operatingCondition.check({ act })).kind === "withheld";

  /** Without waiting for anyone: what was asked just before still holds. */
  function answer<Extra extends { readonly kind: string } = never>(
    { act, ...input }: ActOn,
    name: keyof StopActs,
    isStopping: boolean,
    decide: Decide<Extra>,
  ) {
    const received = { id: act, name, input };
    type Answer = Decided<Extra>["answer"] | { readonly kind: "conflict" } | Withheld;
    const { run, stop } = input;
    // One that comes after the end changes nothing, and does not have to wait.
    if (isStopping && !runs.find(run)?.outcome)
      return (runs.answered(received) as Answer) ?? ({ kind: "withheld" } as const);
    const given = runs.act(run, received, (current) =>
      actOn(current, stop, name, (open) => decide(current, open)),
    );
    wake();
    return given;
  }

  return {
    grantAttempt: async (request) =>
      answer(request, "grantAttempt", await isWithheld("accept"), grantAttempt),
    restartQueue: async (request) =>
      answer(request, "restartQueue", await isWithheld("accept"), restartQueue),
    proceed: async (request) => answer(request, "proceed", await isWithheld("accept"), proceed),
    setLimit: async (request) =>
      answer(request, "setLimit", await isWithheld("accept"), (run, open) =>
        setLimit(run, open, request),
      ),
    // Also in a stop: nothing else lets go of the sandbox then.
    continueFromSafePoint: async (request) =>
      answer(request, "continueFromSafePoint", false, continueFromSafePoint) as ActAnswer,
    async checkAgain(request) {
      const read = () => {
        const found = runs.find(request.run);
        if (!found) throw new Error(`the run ${request.run} does not exist`);
        return found;
      };
      const { definition, process } = read().request;
      const version = definition as DefinitionVersion;
      const [isAccepting, isPreserving, content] = await Promise.all([
        isWithheld("accept"),
        isWithheld("preserve"),
        definitionContent.read({ version }),
      ]);
      // To save the work of an agent goes on while the Installation stops.
      const isAtRisk = read().stops.some(
        ({ stop, causes }) =>
          stop === request.stop && causes.some(({ code }) => code === "not-preserved"),
      );
      const known = content.kind === "read" ? content.definition.processes[process]! : null;
      return answer(request, "checkAgain", isAtRisk ? isPreserving : isAccepting, (run, open) => {
        const { failed, ...decided } = checkAgain(run, open, known, moment());
        const records = failed.map((operation) => ({
          kind: "renew" as const,
          object: objectOfOccurrence(request.run, open.position!),
          operation: operationNames[operation],
        }));
        return { ...decided, records };
      });
    },
  };
}
