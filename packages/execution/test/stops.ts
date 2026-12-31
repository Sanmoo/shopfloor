import type { Risk, StopCode } from "../src/api/types.ts";
import type { Run } from "../src/domain/run.ts";
import * as stops from "../src/domain/stops.ts";

const fact = { code: "a-code", text: "um texto" };
const risk: Risk = {
  episode: "e1",
  cause: { code: "sandbox-silent", text: "o ambiente não responde" },
  safePoint: "c1",
  atRisk: [],
  dataMissing: true,
};
const publishing = (
  run: Run,
  code: Parameters<typeof stops.stopForPublication>[2]["code"],
  now: stops.Moment,
) => stops.stopForPublication(run, run.occurrences[0]!, { code, fact, details: null }, now);
/** How each cause opens. `position`: null when it is of the whole run. */
const openings: Readonly<Record<StopCode, (run: Run, moment: stops.Moment) => Run>> = {
  "attempts-exhausted": (run, now) => stops.stopForAttempts(run, run.occurrences[0]!, fact, now),
  failed: (run, now) => stops.stopForFailure(run, run.occurrences[0]!, fact, now),
  "output-invalid": (run, now) => stops.stopForOutput(run, run.occurrences[0]!, fact, now),
  "preparation-blocked": (run, now) => stops.stopForPreparation(run, "0", fact, null, now),
  "process-unreadable": (run, now) => stops.stopForUnreadableProcess(run, now),
  "queue-exhausted": (run, now) => stops.stopForQueue(run, "0", [], now),
  "access-blocked": (run, now) =>
    stops.stopForAccess(
      run,
      "0",
      { fact, resource: { kind: "resource", type: "model", name: "m" } },
      now,
    ),
  "time-exhausted": (run, now) =>
    stops.stopForLimit(run, run.occurrences[0]!, "time-exhausted", now),
  "cost-exhausted": (run, now) =>
    stops.stopForLimit(run, run.occurrences[0]!, "cost-exhausted", now),
  "reserve-exhausted": (run, now) =>
    stops.stopForLimit(run, run.occurrences[0]!, "reserve-exhausted", now),
  "not-preserved": (run, now) => stops.stopForRisk(run, "0", risk, now),
  "native-held": (run, now) => publishing(run, "native-held", now),
  "native-refused": (run, now) => publishing(run, "native-refused", now),
  "native-unresolved": (run, now) => publishing(run, "native-unresolved", now),
  "internal-failure": (run, now) =>
    stops.stopForDefect(run, "0", { operation: "accept-result", times: 6 }, now),
  "condition-without-value": (run, now) => stops.stopForCondition(run, "0", now),
};
/** The activity in the position 0, or the whole run, stops for these causes: one stop. */
export const stopFor = (run: Run, codes: readonly StopCode[], moment: stops.Moment): Run =>
  codes.reduce((current, code) => openings[code](current, moment), run);
