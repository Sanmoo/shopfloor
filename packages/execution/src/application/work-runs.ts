import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { DefinitionVersion } from "@factory/definition/api/types";
import type { WorkRuns } from "../api/work-runs.ts";
import { isSameContent, requestProblem } from "../domain/request.ts";
import { firstProgress, newRun, unreadableProcess } from "../domain/run.ts";
import type { RunRepository, TechnicalRecords } from "./ports.ts";
import { objectsOf } from "./work.ts";

export function createWorkRuns({
  runs,
  records,
  operatingCondition,
  definitionContent,
  bytesOf,
  newId,
  now,
  wake,
}: {
  readonly runs: RunRepository;
  readonly records: TechnicalRecords;
  readonly operatingCondition: OperatingCondition;
  readonly definitionContent: DefinitionContent;
  /** The size of a text in UTF-8. */
  readonly bytesOf: (text: string) => number;
  readonly newId: () => string;
  readonly now: () => string;
  /** There is something to do with this object. */
  readonly wake: (object: string) => void;
}): WorkRuns {
  return {
    async implement(request) {
      const condition = await operatingCondition.check({ act: "accept" });
      const version = request.definition as DefinitionVersion;
      const content = await definitionContent.read({ version });

      // No `await` from here on: an order or another start that came in the meantime is already recorded, and the next one finds this run.
      const { run, unit, process } = request;
      const known = runs.find(run);
      if (known) return { kind: isSameContent(known.request, request) ? "accepted" : "conflict" };
      if (condition.kind === "withheld") return { kind: "withheld" };
      const startedAt = now();
      const early = {
        level: records.earlyLevel(run),
        reserve: records.earlyReserve(run),
        startedAt,
      };
      if (early.level.level === "ended") return { kind: "already-ended" };
      const busy = runs.openOf(unit);
      if (busy !== undefined) return { kind: "unit-busy", run: busy };
      const definition = content.kind === "read" ? content.definition : null;
      const reason = requestProblem(request, definition, bytesOf);
      if (reason !== undefined) return { kind: "invalid", reason };
      const progress = definition
        ? firstProgress(definition.processes[process]!, startedAt)
        : {
            occurrences: [],
            decisions: [],
            end: null,
            stops: [unreadableProcess(newId(), startedAt)],
          };
      const first = newRun(request, early, progress);
      runs.create(run, first);
      objectsOf(run, first).forEach(wake);
      return { kind: "accepted" };
    },
  };
}
