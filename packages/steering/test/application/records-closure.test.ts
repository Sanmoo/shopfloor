import { expect, test } from "vitest";
import { linked } from "./linked.ts";

test("with the Controller stopped, the line of each thing is taken, until nothing is missing", async () => {
  const place = await linked();
  place.label();
  await place.go(2);
  // Another unit is open, and its Work is about to be born.
  const { kept, create } = place;
  const { unit } = place.works()[0]!;
  const born = kept.works.get(unit)!;
  const closing = async () => {
    const answer = await create({ mode: "cli" }).recordsClosure.check();
    return answer.kind === "pending" ? answer.items.map(({ action }) => action) : answer.kind;
  };
  const cancel = "Cancele: `factory ticket acme/a#41 cancel`.";
  for (const work of [undefined, born]) {
    if (work) kept.works.set(unit, work);
    else kept.works.delete(unit);
    expect(await closing()).toEqual([cancel]);
  }
  const command = { id: "1-c", author: "ana" };
  const request = { command, ticket: "acme/a#41", text: "cancel" };
  expect(await create({ mode: "cli" }).give(request)).toMatchObject({ kind: "pending" });
  expect(await closing()).toEqual(["Inicie o Controlador e espere."]);

  for (let minutes = 0; minutes < 12 && place.isWaiting(); minutes += 1) await place.go(1);
  expect(await closing()).toBe("nothing-pending");
});
