import { expect, test } from "vitest";
import { label } from "../application/installation.ts";
import { steeringFor } from "./steering.ts";

type Calls = readonly { readonly cost: number }[];
const pointsOf = (calls: Calls) => calls.reduce((sum, { cost }) => sum + cost, 0);

/** The points are the ones that GitHub charged for the same query. */
test.for([
  { name: "E0", tickets: 0, works: 0, sources: 1, calls: 1, points: 1, ceiling: 60 },
  { name: "E1", tickets: 20, works: 3, sources: 1, calls: 1, points: 1, ceiling: 120 },
  { name: "E2", tickets: 44, works: 34, sources: 11, calls: 1, points: 1, ceiling: 120 },
  { name: "E3", tickets: 110, works: 100, sources: 25, calls: 2, points: 3, ceiling: 360 },
])("$name: $calls calls and $points points in each cycle", async (scenario, t) => {
  const { tickets, works, sources, calls, points, ceiling } = scenario;
  const names = Array.from({ length: sources }, (_, index) => `acme/s${index}`);
  const place = await steeringFor(t, Object.fromEntries(names.map((name) => [name, label])));
  const { world, module, cycle, cycles, asked, admit, limiter, expectSound } = place;
  const repositories = names.map((name, index) => world.create(name, index + 1));
  const issues = Array.from({ length: tickets }, (_, index) =>
    world.open(repositories[index % sources]!, index + 1, label),
  );
  module().start();
  await cycle();
  for (const issue of issues.slice(0, works)) admit(issue);
  asked();

  await cycles(3);
  const inThree = asked();
  expect(inThree).toHaveLength(3 * calls);
  expect(pointsOf(inThree)).toBe(3 * points);
  expect(limiter.usage().modules).toMatchObject([
    { module: "steering", hourlyCeiling: ceiling, aboveCeiling: false },
  ]);
  asked();

  // One label changes: somebody asks for a ticket, and then takes the label away.
  const late = world.open(repositories[0]!, 1000, label);
  for (const labels of [[label], []]) {
    late.labels = labels;
    await cycles(1);
    const more = asked();
    expect(more.length).toBeLessThanOrEqual(calls + 2);
    expect(pointsOf(more)).toBeLessThanOrEqual(points + 3);
  }
  expectSound();
});
