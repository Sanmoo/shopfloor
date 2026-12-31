import type { ChangeTools } from "@factory/execution/api/change-tools";
import { expect, test } from "vitest";
import type { Point } from "../../src/domain/change.ts";
import { begin, commits, dirty, type Place, point, threeTimes } from "./working.ts";
import { minute, w1 } from "./installation.ts";

type Request = Parameters<ChangeTools["requestPreservation"]>[0];
const activity = { unit: w1, run: "r1", position: "0", attempt: 1 };
const request: Request = { ...activity, sandbox: "S1", call: "i1/1" };

/** The agent asks, and 5 minutes go by. */
async function ask(place: Place, other: Partial<Request> = {}, created = place.create()) {
  const asked = created.requestPreservation({ ...request, ...other });
  asked.catch(() => undefined);
  await place.clock.advance(5 * minute);
  return await asked;
}
const saved = (commit: string) => ({ kind: "answered", text: `Saved up to commit ${commit}.` });
const nothingNew = { kind: "answered", text: "There is nothing new to save." };
const notNow = {
  kind: "tool-error",
  text: "Your commits could not be saved now. Go on, and try again later.",
};

test.for<{
  readonly when: string;
  readonly mayModify?: boolean;
  readonly begin: (place: Place) => void | Promise<void>;
  readonly expected: object;
  readonly points?: readonly Point[];
  readonly loose?: readonly string[];
}>([
  {
    when: "there are commits: nobody looks at the files",
    begin: ({ leave }) => leave("c2", dirty),
    expected: saved("c2"),
    points: [point("c2")],
  },
  {
    when: "there is no commit",
    begin: ({ leave }) => leave("a1", dirty),
    expected: nothingNew,
  },
  {
    when: "the commits already came",
    async begin(place) {
      place.leave("c1");
      await ask(place, { call: "i1/0" });
    },
    expected: nothingNew,
    points: [point("c1")],
  },
  {
    when: "the agent is in another branch, with a commit in each one",
    begin: ({ leave }) => leave("d1", { branch: "c2" }),
    expected: saved("c2"),
    points: [point("c2")],
    loose: ["d1"],
  },
  {
    when: "the agent may only read",
    mayModify: false,
    begin: ({ leave }) => leave("c1"),
    expected: saved("c1"),
    points: [point("c1", { refusal: "content-changed" })],
  },
  {
    when: "the sandbox answers in the third step",
    begin({ leave, s1 }) {
      leave("c1");
      s1.troubles.push("silent", "refused");
    },
    expected: saved("c1"),
    points: [point("c1")],
  },
])("answered: $when", async ({ mayModify, begin: happen, expected, points = [], loose = [] }) => {
  const place = await begin(mayModify);
  await happen(place);
  expect(await ask(place)).toEqual(expected);
  expect(place.changeOf()).toMatchObject({ occurrences: [{ points }], loose, episodes: [] });
  expect(place.preservation.told).toEqual([]);

  // The same call, and the commits of now are of another one.
  place.leave("e1");
  expect(await ask(place)).toEqual(expected);
  expect(place.changeOf()).toMatchObject({ occurrences: [{ points }] });
});

test("it could not: there is an episode, until any other try works", async () => {
  const place = await begin();
  const { leave, local, changeOf, preservation } = place;
  leave("c1");
  local.receiving = "full";
  expect(await ask(place)).toEqual(notNow);
  // The agent goes on: there may always be more.
  const episode = { cause: { code: "installation-full" }, atRisk: commits("c1") };
  expect(changeOf().episodes).toMatchObject([{ ...episode, isOpen: true, isDataMissing: true }]);

  local.receiving = null;
  expect(await ask(place)).toEqual(notNow);
  expect(await ask(place, { call: "i1/2" })).toEqual(saved("c1"));
  expect(changeOf().episodes).toMatchObject([{ isOpen: false }]);
  expect(preservation.told).toEqual(["openEpisode S1 e1", "closeEpisode S1 e1"]);
});

test("the sandbox never said what it has: there may be something, and nobody knows what", async () => {
  const place = await begin();
  place.s1.troubles.push(...threeTimes("silent" as const));
  expect(await ask(place)).toEqual(notNow);
  const episode = { cause: { code: "sandbox-silent" }, atRisk: [], isDataMissing: true };
  expect(place.changeOf().episodes).toMatchObject([episode]);
});

test("without its repository, nobody knows yet: the agent asks again, and the same call is another try", async () => {
  const place = await begin();
  const { leave, local, github, changeOf } = place;
  leave("c1");
  local.repositories.clear();
  github.isDown = true;
  expect(await ask(place)).toEqual(notNow);
  expect(changeOf().episodes).toEqual([]);
});

test("a sandbox that was let go of is not at risk any more", async () => {
  const place = await begin();
  place.leave("c1");
  await place.preserve();
  place.leave("c2");
  expect(await ask(place)).toEqual(notNow);
  expect(place.changeOf().episodes).toEqual([]);
  expect(place.preservation.told).toEqual(["release S1"]);
});

test("while the sandbox is let go of, the agent has its answer in time, and no episode comes after it", async () => {
  const place = await begin();
  const { clock, leave, preservation, changeOf } = place;
  leave("c1");
  const created = place.create();
  const { standIn } = preservation;
  const release = standIn.release.bind(standIn);
  standIn.release = async (what) => {
    await clock.sleep(6 * minute);
    return await release(what);
  };
  const preserved = place.preserve({}, created);
  await clock.advance(0);
  const asked = created.requestPreservation(request);
  expect(await preserved).toEqual({ kind: "preserved" });
  expect(await asked).toEqual(notNow);
  expect(changeOf().episodes).toEqual([]);
  expect(preservation.told).toEqual(["release S1"]);
});

test("only a sandbox that has the code of the unit can ask", async () => {
  const place = await begin();
  await expect(ask(place, { sandbox: "S9" })).rejects.toThrow("S9 has no code of the unit");
  await expect(ask(place, { unit: "nobody" })).rejects.toThrow("no code of the unit nobody");
});

test("when the module stops, nothing is recorded, and nobody waits", async () => {
  const place = await begin();
  const created = place.create();
  place.s1.troubles.push(...threeTimes("silent" as const));
  const asked = created.requestPreservation(request);
  asked.catch(() => undefined);
  await place.clock.advance(0);
  created.stop();
  await expect(asked).rejects.toThrow("the module stopped");
  expect(place.answers.told.size).toBe(0);
  expect(place.changeOf().episodes).toEqual([]);
});

test.each([
  ["to say where the agent is", 161],
  ["to give the commits", 161],
  // The third one would begin after 4 minutes.
  ["to give the commits", 120],
])(
  "a sandbox takes minutes %s: a step that would go past the 5 does not begin, and the answer comes before (%i s)",
  async (what, seconds) => {
    const place = await begin();
    const { clock, s1, leave, changeOf } = place;
    leave("c1");
    let steps = 0;
    const goSilent = () => {
      // With the repetitions of who asks it.
      s1.delay = async () => {
        steps += 1;
        await clock.sleep(seconds * 1000);
      };
      s1.isBroken = true;
    };
    if (what === "to give the commits") s1.onTake = goSilent;
    else goSilent();
    const began = clock.elapsed();
    const asked = place.create().requestPreservation(request);
    const took = asked.then(() => clock.elapsed() - began);
    await clock.advance(5 * minute);
    expect(await asked).toEqual(notNow);
    expect(await took).toBeLessThan(5 * minute);
    await clock.advance(10 * minute);
    expect(steps).toBe(2);
    expect(new Set(s1.seconds)).toEqual(new Set([60]));
    expect(changeOf().episodes).toMatchObject([{ isOpen: true }]);
  },
);

test("what comes after the answer counts, and nothing else touches the sandbox before that", async () => {
  const place = await begin();
  const { clock, s1, leave, changeOf, preserve } = place;
  leave("c1");
  const order: string[] = [];
  s1.onTake = () => {
    s1.delay = async () => {
      s1.delay = async () => {};
      await clock.sleep(6 * minute);
      order.push("taken");
    };
  };
  const created = place.create();
  const asked = created.requestPreservation(request);
  await clock.advance(5 * minute);
  expect(await asked).toEqual(notNow);
  expect(changeOf()).toMatchObject({ occurrences: [{ points: [] }], episodes: [{ isOpen: true }] });

  s1.onRead = () => {
    order.push("read");
    expect(changeOf().occurrences[0]!.points).toEqual([point("c1")]);
    expect(changeOf().episodes).toMatchObject([{ isOpen: false }]);
  };
  expect(await preserve({ final: false }, created)).toEqual({ kind: "preserved" });
  expect(order).toEqual(["taken", "read"]);
  // The answer that the agent read is still the one.
  expect(await ask(place)).toEqual(notNow);
});
