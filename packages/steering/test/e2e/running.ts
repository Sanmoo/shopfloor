import { textOf } from "@factory/shared/clock";
import { failures } from "@factory/shared/work-loop";
import { expect, type TestContext, vi } from "vitest";
import { cycleIn, ticketsIn } from "../../src/adapters/records.ts";
import { createControl } from "../../src/application/control.ts";
import { dueTo, type Work } from "../../src/domain/work/work.ts";
import { idOf, label } from "../application/installation.ts";
import type { Issue } from "../doubles/github.ts";
import { steeringFor } from "./steering.ts";

const until = { interval: 1, timeout: 5_000 };

/** The real module, with a run in the Work of each ticket. The loop only goes on when a test asks for a cycle. */
export async function runningFor(t: TestContext, ...numbers: readonly number[]) {
  const place = await steeringFor(t);
  const { world, module, entry, cycle, clock, ticketOf, works, database, deps, provider } = place;
  place.resources.slots.limit = numbers.length;
  const repository = world.create("acme/a", 1);
  const issues = numbers.map((number) => world.open(repository, number, label));
  // By the column: a test may damage either document. Also after it ended.
  const unitOf = (issue: Issue) =>
    String(database.read.one("SELECT id FROM works WHERE ticket = ?", idOf(issue))?.["id"]);
  const workOf = (issue: Issue) => works.find(unitOf(issue)) as Work;

  const now = () => textOf(clock.now());
  entry.isOpen = true;
  module().start();
  await cycle();
  await vi.waitFor(() => {
    for (const issue of issues) expect(workOf(issue)).toMatchObject({ status: "active" });
    for (const { comments } of issues) expect(comments).toHaveLength(1);
  }, until);
  // GitHub shows the claim.
  await clock.advance(10_000);
  await vi.waitFor(() => {
    for (const issue of issues) expect(ticketOf(issue)!.effects).toEqual([]);
  }, until);
  await clock.advance(50_000);
  await cycle();
  await vi.waitFor(() => {
    for (const { shown, start } of issues.map(workOf))
      expect({ code: shown.code, start }).toEqual({ code: "running", start: null });
  }, until);
  await module().stop();

  const tickets = ticketsIn(database, clock);
  const control = createControl({
    tickets,
    records: cycleIn(database),
    works,
    now,
    newId: () => "",
    operatingCondition: place.operatingCondition,
  });
  /** Every Work has taken on what the last cycle recorded, and Execution knows of it, or somebody cannot. */
  const isSettled = () => {
    const broken = failures(database).map(({ object }) => object);
    for (const unit of issues.map(unitOf)) {
      if (broken.includes(`work/${unit}`)) continue;
      const work = works.find(unit) as Work;
      if (work.status !== "ended") expect(control.pending(unit, work)).toBeNull();
      const isBroken = broken.includes(`work-debts/${unit}/execution`);
      if (!isBroken) expect(dueTo(works.find(unit) as Work, "execution")).toBeUndefined();
    }
  };

  /** The next cycle, and what the loop does after it. Then the loop stops. */
  async function pass(check = isSettled) {
    module().start();
    await clock.advance(60_000);
    await cycle();
    await vi.waitFor(check, until);
    await module().stop();
  }
  /** GitHub does not answer to the next cycle. */
  async function doubt() {
    provider.trouble({ kind: "server-error", status: 502 }, { module: "steering", times: 1 });
    await pass();
    // Without it, to read the tickets again would be enough for a `yes`.
    for (const issue of issues) expect(workOf(issue).currentRun!.level).toBe("suspended");
  }
  /** From now on, whatever is not of this module throws, also in a module that is created later. */
  function isolate() {
    const { administration, definition, resources, execution, engineering, github } = deps;
    const modules = [administration, definition, resources, execution, engineering];
    const others = [...modules.flatMap((module) => Object.values<object>(module)), github];
    for (const other of others)
      for (const [name, member] of Object.entries(other))
        if (typeof member === "function")
          Object.assign(other, {
            [name]: () => {
              throw new Error(`${name} was called`);
            },
          });
  }

  return {
    ...place,
    issues,
    requestOf: (issue: Issue) => ({ unit: unitOf(issue), run: workOf(issue).currentRun!.run }),
    pass,
    doubt,
    isolate,
  };
}
