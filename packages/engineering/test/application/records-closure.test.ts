import { expect, test } from "vitest";
import { noComment } from "../../src/domain/comment.ts";
import { newMerge } from "../../src/domain/merge.ts";
import { attempted, type Publication } from "../../src/domain/publication.ts";
import { minute, w1, w2 } from "./installation.ts";
import { accepted } from "./publishing.ts";
import { point } from "./working.ts";

const subject = "Trabalho factory/42-9f3a1c2e";
const wait = "Inicie o Controlador e espere.";
const waitOrCheck = `${wait} Se demorar, mande conferir com \`check\`.`;
const noAnswer = { cause: "Um envio ao GitHub ainda não tem resposta.", action: waitOrCheck };
const notConfirmed = "A integração do PR #1 ainda não foi confirmada.";

/** W1 ended after its version was published, with its comment, and nothing is missing. W2 is gone. */
async function over() {
  const place = await accepted();
  await place.ask();
  await place.finish();
  await place.create().comment();
  await place.preserve({ nothingRan: true });
  place.changes.delete(w2);
  place.change({ endedAt: "2026-12-26T12:00:00.000Z" });
  return {
    ...place,
    check: () => place.create().closure.check(),
    /** Somebody merged it. */
    merge: (outcome: "integrated" | null, isTold = false) => {
      const own = place.pullRequests.get(w1)!;
      const merge = { ...newMerge(""), outcome, isTold };
      place.pullRequests.set(w1, { ...own, linked: { ...own.linked!, state: "merged", merge } });
    },
  };
}
type Place = Awaited<ReturnType<typeof over>>;
const nothing = { kind: "nothing-pending", unpublished: [] };

test("all that the unit made is on GitHub", async () => {
  const place = await over();
  expect(await place.check()).toEqual(nothing);
  place.merge("integrated", true);
  expect(await place.check()).toEqual(nothing);
});

const sending = { at: "", body: "", absences: 0 };
const blocked = { at: "", code: "comment-no-answer" } as const;
const notReleased = { cause: "A Sandbox `S1` ainda não foi liberada.", action: wait };
test.each<[string, (place: Place) => unknown, ...{ cause: string; action: string }[]]>([
  [
    "the unit goes on",
    ({ change }) => change({ endedAt: null }),
    {
      cause: "O Trabalho não terminou.",
      action: "Inicie o Controlador e espere o fim dele, ou cancele-o.",
    },
  ],
  ["nobody said what became of a sandbox", ({ change }) => change({ left: [] }), notReleased],
  [
    "Resources was not told that a sandbox may end",
    ({ change }) => change({ debts: [{ sandbox: "S1", act: "release" }] }),
    notReleased,
  ],
  [
    "the work of a sandbox is at risk",
    async ({ change, leave, local, preserve }) => {
      change({ left: [] });
      leave("c2");
      local.receiving = "damaged";
      await preserve();
    },
    {
      cause: "Há progresso em risco: os commits chegaram do ambiente com defeito.",
      action: "Inicie o Controlador e, pelo Aviso, tente guardar de novo ou aceite a perda.",
    },
  ],
  [
    "nobody knows whether something arrived on GitHub",
    ({ publications }) => {
      const [[id, one]] = [...publications] as [[string, Publication]];
      publications.set(id, attempted(one, "2026-12-26T10:00:00.000Z", null));
    },
    noAnswer,
  ],
])("%s", async (_, happen, ...missing) => {
  const place = await over();
  await happen(place);
  const items = missing.map((each) => ({ subject, ...each }));
  expect(await place.check()).toEqual({ kind: "pending", items });
});

test("the work that was at risk is here now: only the Installation has it", async () => {
  const place = await over();
  place.change({ left: [] });
  place.leave("c2");
  place.local.receiving = "damaged";
  await place.preserve({ cessation: 2 });
  place.local.receiving = null;
  await place.preserve({ cessation: 3 });
  expect(await place.check()).toEqual({ kind: "nothing-pending", unpublished: [w1] });
});

test("a comment without answer holds the records, until the Factory no longer writes it", async () => {
  const place = await over();
  place.comments.set(w1, { ...noComment, sending });
  const items = [{ subject, ...noAnswer }];
  expect(await place.check()).toEqual({ kind: "pending", items });
  place.comments.set(w1, { ...noComment, sending, blocked });
  expect(await place.check()).toEqual(nothing);
});

test("a branch that nobody knows whether arrived holds the records, until the unit ends and the Factory no longer looks for it", async () => {
  const place = await accepted();
  place.github.fates.push("vanished");
  await place.ask();
  await place.create().send();
  await place.preserve({ nothingRan: true });
  place.changes.delete(w2);
  const items = [{ subject, ...noAnswer }];
  place.change({ endedAt: "2026-12-26T12:00:00.000Z" });
  const check = () => place.create().closure.check();
  expect(await check()).toEqual({ kind: "pending", items });
  // The repository is gone for good.
  place.github.isDown = true;
  await place.clock.advance(13 * 60 * minute);
  await place.create().send();
  expect(await check()).toEqual({ kind: "nothing-pending", unpublished: [w1] });
  place.change({ endedAt: null });
  expect(await check()).toMatchObject({ kind: "pending", items: [{}, ...items] });
});

test("a merge holds the records until Steering knows where it went, and not when nobody may ever know", async () => {
  const place = await over();
  place.merge("integrated");
  const untold = [{ subject, cause: notConfirmed, action: wait }];
  expect(await place.check()).toEqual({ kind: "pending", items: untold });
  place.merge(null);
  expect(await place.check()).toEqual(nothing);
  place.change({ endedAt: null });
  const undetermined = { subject, cause: notConfirmed, action: waitOrCheck };
  expect(await place.check()).toMatchObject({ kind: "pending", items: [{}, undetermined] });
});

test.each<[string, (place: Place) => unknown]>([
  ["a version after the one on GitHub", ({ promote }) => promote("c2")],
  ["work that is in no version", ({ change }) => change({ loose: ["d1"] })],
  [
    "the last point of an activity",
    ({ change, changeOf }) =>
      change({
        occurrences: changeOf().occurrences.map((each) => ({
          ...each,
          points: [point("c1"), point("c2")],
        })),
      }),
  ],
  [
    "a commit that was refused",
    ({ change, changeOf }) =>
      change({
        occurrences: changeOf().occurrences.map((each) => ({
          ...each,
          points: [point("x1", { refusal: "unrelated-history" }), point("c1")],
        })),
      }),
  ],
  [
    "a version that never left",
    ({ publications, pullRequests }) => [publications, pullRequests].forEach((all) => all.clear()),
  ],
])("the team knows that only the Installation has %s", async (_, happen) => {
  const place = await over();
  await happen(place);
  expect(await place.check()).toEqual({ kind: "nothing-pending", unpublished: [w1] });
});
