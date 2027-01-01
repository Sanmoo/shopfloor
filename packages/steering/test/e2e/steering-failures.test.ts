import {
  type FailureMoment,
  failureMoments,
  steeringFailuresContractTests,
  steeringFailuresStandIn,
} from "../../api-test/steering-failures.ts";
import type { FailedStep } from "../../src/domain/work/work.ts";
import { today } from "./recording.ts";
import { ticketsFor } from "./ticket-moments.ts";

steeringFailuresContractTests("stand-in", async () => {
  const failures = steeringFailuresStandIn();
  return {
    open: async () => failures,
    reach: async (moment) => void (failures.kept = { ...failures.kept, ...failureMoments[moment] }),
  };
});

steeringFailuresContractTests("real", async (t) => {
  const { restart, facts, works, database, damage, id, units } = await ticketsFor(t);
  const [first, second] = units;
  const run = (sql: string, ...values: readonly (string | number)[]) =>
    database.transaction((db) => db.run(sql, ...values));
  const fail = (change: Partial<FailedStep>) =>
    works.update(second, (work) => ({
      ...work,
      failed: {
        step: "register-unit",
        failures: 5,
        since: today("06:10"),
        retryAt: today("07:15"),
        code: "name-taken",
        reason: null,
        ...change,
      },
    }));
  const breakAt = (times: number) =>
    run(
      "INSERT INTO failures VALUES (?, 'evaluate', ?, ?, ?, 'Error: broken', 0)",
      `work/${second}`,
      times,
      today("06:10"),
      today("07:04"),
    );
  const damageReadings = (unit: string) =>
    run("INSERT INTO tracker_readings VALUES (?, '{}')", unit);
  const reached: Readonly<Record<FailureMoment, () => void>> = {
    "nothing stopped": () => {},
    "something broke once": () => breakAt(1),
    "something broke five times, and a Work waits for it": () => breakAt(5),
    "a step failed four times": () => fail({ failures: 4 }),
    "a step failed five times": () => fail({}),
    "a step stopped": () => fail({ step: "slot", failures: 1, retryAt: null, code: "conflict" }),
    "an effect may be there, and the Factory still looks for it":
      facts["an effect that may be there"],
    "an effect stopped without an answer": facts["an effect that stopped without an answer"],
    "GitHub refused an effect": facts["an effect that GitHub refused"],
    "the ticket is damaged": () => damage("tickets", id),
    "its first Work is damaged": () => damage("works", first),
    "what the agents of its first Work, which is over, read is damaged": () =>
      damageReadings(first),
    "what the agents of its second Work read is damaged": () => damageReadings(second),
  };
  return {
    open: async () => (await restart()).steeringFailures,
    reach: async (moment) => reached[moment](),
  };
});
