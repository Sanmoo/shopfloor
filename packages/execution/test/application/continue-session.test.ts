import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import type { Run } from "../../src/domain/run.ts";
import type { Move } from "../doubles/agent-script.ts";
import { invocation } from "../invocation.ts";
import { definition, start } from "./preparing.ts";
import { bash, says, type Started, starting } from "./starting.ts";

type Level = Run["level"]["level"];
const setLevel = ({ run, runControl }: Started, level: Level) =>
  runControl.setLevel({ run: "r1", version: run().level.version + 1, level });

/** An agent of the activity worked, and the team interrupted it. */
async function interrupted(moves: readonly Move[] = [says, bash]) {
  const place = await starting({}, moves);
  const { working } = await place.work();
  await setLevel(place, "interrupted");
  await place.cease();
  await working;
  return place;
}
/** The next one begins, and is interrupted too. */
async function next(place: Started) {
  await setLevel(place, "free");
  const { working } = await place.work();
  const { context, heard } = place;
  const found = { context: context()!, session: heard.at(-1)!.order.session };
  await setLevel(place, "interrupted");
  await place.cease();
  await working;
  return found;
}
const kept = (place: Started) => `contents/${place.occurrence().session!.digest}`;

test("the conversation that was kept goes on, and says what got no answer", async () => {
  const place = await interrupted();
  const file = kept(place);
  place.kept.calls.set(place.last().id, [
    { number: 1, delegation: null, tool: "bash", endedAt: null, mayRun: false },
    {
      number: 2,
      delegation: null,
      tool: "read",
      endedAt: "2026-12-30T10:00:00.000Z",
      mayRun: false,
    },
    { number: 3, delegation: null, tool: "delegate", endedAt: null, mayRun: false },
  ]);
  const { context, session } = await next(place);
  expect(session).toEqual({ file });
  expect(context).toMatchObject({
    kind: "resumed",
    recovery: [],
    unanswered: [{ tool: "bash" }],
    interrupted: [],
  });
  expect(place.run().invocations.map((each) => each.session)).toEqual(["session-1", "session-1"]);
});

test("also in another sandbox, with what Engineering says of the code that came back", async () => {
  const place = await interrupted();
  const file = kept(place);
  place.engineering.commits.set("c2", { "a.ts": "two" });
  place.engineering.points.set("u1", "c2");
  place.set({ sandbox: null });
  const { context, session } = await next(place);
  expect(session).toEqual({ file });
  expect(context).toMatchObject({
    kind: "resumed",
    code: [{ commit: "c2" }],
    recovery: [{ text: "Your earlier work on this task is back, at commit c2." }],
  });
  // It worked there, and what it was told may not hold any more.
  expect((await next(place)).context).toMatchObject({ kind: "resumed", recovery: [] });
});

test("what Engineering says is told again while nobody acted on it", async () => {
  const moves: Move[] = [says, bash];
  const place = await interrupted(moves);
  place.engineering.commits.set("c2", { "a.ts": "two" });
  place.engineering.points.set("u1", "c2");
  place.set({ sandbox: null });
  moves.splice(0, moves.length, { hang: true });
  const { context } = await next(place);
  expect(context.recovery).toHaveLength(1);
  expect((await next(place)).context.recovery).toEqual(context.recovery);
});

test("the agents that it called and were interrupted are told", async () => {
  const turn = [bash];
  const place = await interrupted([
    { delegate: "spec-reviewer", prompt: "Review.", turn: [says] },
    { delegate: "spec-reviewer", prompt: "Review.", turn },
  ]);
  expect(place.last().delegations).toMatchObject([
    { outcome: "completed" },
    { outcome: "interrupted" },
  ]);
  const { context } = await next(place);
  expect(context.interrupted).toEqual([{ agent: "spec-reviewer" }]);
});

describe("a conversation that is not whole begins again, and the agent knows it", () => {
  test.each<[string, (place: Started, file: string) => void, string, string]>([
    [
      "the file is gone",
      ({ files }, file) => void files.texts.delete(file),
      "session-missing",
      "cannot be found",
    ],
    [
      "it was changed",
      ({ files }, file) => void files.texts.set(file, "{}"),
      "session-altered",
      "was changed by someone else",
    ],
    [
      "it cannot be read",
      ({ files }, file) => {
        const get = files.texts.get.bind(files.texts);
        files.texts.get = (path) => {
          if (path === file) throw new Error(`EACCES: ${file}`);
          return get(path);
        };
      },
      "session-unreadable",
      "cannot be read",
    ],
  ])("%s", async (_name, damage, code, reason) => {
    const place = await interrupted();
    damage(place, kept(place));
    const { context, session } = await next(place);
    expect(session).toBeNull();
    expect(context).toMatchObject({
      kind: "first",
      inputs: "/workspace/inputs/0",
      recovery: [
        {
          code,
          text: `Another process worked on this task before you, and its conversation ${reason}. Check what is already done before you begin.`,
        },
      ],
      unanswered: [],
    });
    expect(place.log).toContainEqual({ code, run: "r1", position: "0" });
    // The new one took its place.
    expect(place.occurrence().session!.session).toBe("session-2");
  });

  test.each([
    ["nothing was kept", null, "session-missing"],
    ["the agent said nothing in it", "", "session-missing"],
    ["it was cut in the middle before it was kept", '{"session":', "session-unreadable"],
  ])("%s", async (_name, text, code) => {
    const place = await interrupted();
    const digest = createHash("sha256")
      .update(text ?? "")
      .digest("hex");
    if (text !== null) place.files.write(`contents/${digest}`, text);
    const session = text === null ? null : { session: null, digest };
    place.set({ occurrences: [{ ...place.occurrence(), session }] });
    const { context } = await next(place);
    expect(context).toMatchObject({ kind: "first", recovery: [{ code }] });
  });
});

describe("nobody worked before: nothing is lost, and the next one is told nothing of it", () => {
  test("the agent never opened", async () => {
    const place = await starting({}, [says, bash]);
    place.machine.opening.of = () => "it refuses";
    await place.look();
    await place.cease();
    place.machine.opening.of = () => "at once";
    const { context } = await next(place);
    expect(context).toMatchObject({ kind: "first", recovery: [] });
    expect(place.heard[0]!.message).toMatchObject({ prompt: definition.prompts["build"] });
  });

  test("only the agent of another activity did", async () => {
    const other = invocation({
      id: "i0",
      position: "1",
      end: { at: start, cause: "level" },
      goneAt: start,
      endedAt: start,
      commands: "stopped",
    });
    const place = await starting({ invocations: [other] }, [says, bash]);
    const call = { number: 1, delegation: null, tool: "bash", endedAt: start, mayRun: false };
    place.kept.calls.set("i0", [call]);
    const { context } = await next(place);
    expect(context).toMatchObject({ kind: "first", recovery: [] });
  });

  test("the model never answered", async () => {
    const place = await interrupted([{ hang: true }]);
    const { context } = await next(place);
    expect(context).toMatchObject({ kind: "first", recovery: [] });
    expect(place.log).toEqual([]);
  });
});
