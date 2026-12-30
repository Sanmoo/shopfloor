import { expect, test } from "vitest";
import { idOf, installation, label, minute } from "./installation.ts";

/**
 * One cycle in which something happens to each ticket: one lost the label, one was transferred, one is new, and the source of
 * two, which was in trouble, works again: one of them is closed, and the other still does not come.
 */
async function busyCycle() {
  const place = installation({ "acme/a": label, "acme/b": label });
  const { world, create, admit, clock, writes, tracker } = place;
  const repository = world.create("acme/a", 1);
  const other = world.create("acme/b", 2);
  const withdrawn = world.open(repository, 1, label);
  const transferred = world.open(repository, 2, label);
  const hidden = world.open(other, 3, label);
  const lost = world.open(other, 5, label);
  const { look } = create();
  await look();
  const ids = [withdrawn, transferred, hidden].map((issue) => admit(issue));
  const idLost = admit(lost);

  // The first failure is of all, and the second one of the source alone.
  tracker.refuse = (repositories) =>
    repositories.includes("acme/b") ? { kind: "failed", notBefore: null } : null;
  for (const wait of [minute, 2 * minute]) {
    await clock.advance(minute);
    await look();
    if (wait > minute) await clock.advance(minute);
  }
  tracker.refuse = () => null;
  hidden.isOpen = false;
  lost.answer = "lost";
  withdrawn.labels = [];
  transferred.fate = "transferred";
  const found = world.open(repository, 4, label);
  await clock.advance(minute);
  writes.done = 0;
  return { ...place, ids, lost, idLost, idFound: idOf(found) };
}

const writesOfAll = 9;
test("the cycle has as many writes as the falls below", async () => {
  const { create, writes } = await busyCycle();
  const { look, follow } = create();
  await look();
  await follow();
  expect(writes.done).toBe(writesOfAll);
});

test.each(Array.from({ length: writesOfAll + 1 }, (_, last) => last))(
  "a fall after %i writes of a cycle loses nothing, and nobody seems authorized by what was not read",
  async (last) => {
    const { create, writes, ids, lost, idLost, idFound, kept, clock, tracker } = await busyCycle();
    writes.last = last;
    const before = create();
    // The follow of a process that fell throws too.
    await before
      .look()
      .then(before.follow)
      .catch(() => {});
    expect(writes.done).toBe(last);

    writes.last = Number.POSITIVE_INFINITY;
    const { look, follow, authorization } = create();
    // Its source was in trouble: until the reading is recorded, that is what holds.
    expect(authorization(ids[2]!).state).not.toBe("authorized");
    expect(authorization(idLost).state).toBe("inconclusive");
    lost.answer = "whole";
    tracker.asked.length = 0;
    await look();
    // Only the fall before the first write leaves the cycle to be started.
    expect(tracker.asked.length > 0).toBe(last === 0);

    await clock.advance(minute);
    await look();
    await follow();
    expect(ids.map((id) => authorization(id).fact?.code)).toEqual([
      "label-removed",
      "out-of-source",
      "ticket-closed",
    ]);
    expect(authorization(idLost).state).toBe("authorized");
    expect(kept.tickets.get(idFound)).toMatchObject({ observations: 1, asksToEnter: true });
    expect(kept.sources.map(({ trouble }) => trouble)).toEqual([null, null]);
    expect(kept.cycle).toMatchObject({ trouble: null, unread: {} });
    expect(await follow()).toEqual([]);
  },
);
