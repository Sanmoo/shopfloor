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
  const cancel = "Cancele: `factory ticket 'acme/a#41' cancel`.";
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

test("what a delivery left behind: the notice, and the loss that somebody already accepted", async () => {
  const place = await linked();
  place.label();
  await place.go(2);
  place.publish(false);
  place.fail();
  await place.go(1);
  place.tracker.send = async () => ({ kind: "withheld" });
  place.merge();
  await place.go(3);
  const { create } = place;
  const command = { id: "1-c", author: "ana" };
  await create({ mode: "cli" }).give({ command, ticket: "acme/a#41", text: "w1 discard 64b23e" });
  const answer = await create({ mode: "cli" }).recordsClosure.check();
  const wait = "Inicie o Controlador e espere.";
  expect(answer.kind === "pending" && answer.items).toEqual(
    expect.arrayContaining([
      {
        subject: "Comando `w1 discard 64b23e` em acme/a#41",
        cause: "Ainda não terminou.",
        action: wait,
      },
      {
        subject: "Aviso do que w1 deixou por guardar em acme/a#41",
        cause: "O GitHub ainda não confirmou.",
        action: `${wait} Se parou: \`factory ticket 'acme/a#41' check\`.`,
      },
    ]),
  );
});
