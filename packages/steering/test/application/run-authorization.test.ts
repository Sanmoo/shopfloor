import { expect, test } from "vitest";
import { label, minute } from "./installation.ts";
import { running } from "./working.ts";

async function asked() {
  const place = await running();
  const { advanceAuthorization, workAuthorization } = place.process;
  const request = { unit: place.unit, run: "r1" };
  return {
    ...place,
    request,
    /** To both contracts. One says the code and the text, and the other only the text. */
    ask: async () => [
      await advanceAuthorization.check(request),
      await workAuthorization.forRunEffect(request),
    ],
  };
}
const no = (code: string, text: string) => [
  { kind: "no", reason: { code, text } },
  { kind: "no", reason: text },
];

test("a withdrawal holds before the Work takes it on, and the label that comes back does not undo it", async () => {
  const { process, ask, clock, issue, work, kept, id } = await asked();
  expect(await ask()).toEqual([{ kind: "yes" }, { kind: "yes" }]);
  for (const labels of [[], [label]]) {
    issue.labels = labels;
    await clock.advance(minute);
    await process.look();
    expect(work().status).toBe("active");
    expect(await ask()).toEqual(no("ticket-withdrawn", "o Ticket não autoriza mais este Trabalho"));
  }
  await process.control();
  // What is certain does not need the ticket.
  kept.damaged.add(id);
  expect(await ask()).toEqual(no("work-ending", "o Trabalho está sendo encerrado"));
});

test("a batch that fails is not known at once, and the next one frees the run only through its Work", async () => {
  const { process, ask, clock, tracker } = await asked();
  const unknown = [{ kind: "inconclusive" }, { kind: "inconclusive" }];
  tracker.refuse = () => ({ kind: "failed", notBefore: null });
  await clock.advance(minute);
  await process.look();
  expect(await ask()).toEqual(unknown);
  await process.control();
  expect(await ask()).toEqual(unknown);

  tracker.refuse = () => null;
  await clock.advance(2 * minute);
  await process.look();
  expect(await ask()).toEqual(no("held", "o Trabalho está suspenso"));
  await process.control();
  expect(await ask()).toEqual([{ kind: "yes" }, { kind: "yes" }]);
});

test("another cycle that was delivered holds at once", async () => {
  const { ask, kept, id, ticket } = await asked();
  kept.tickets.set(id, {
    ...ticket(),
    delivered: { cycle: 1, url: "https://github.com/acme/a/pull/7" },
  });
  expect(await ask()).toEqual(
    no("delivered-elsewhere", "outro Trabalho deste Ticket já foi entregue"),
  );
});

test("to ask about a unit that never had a Work is a defect", async () => {
  const { process } = await running();
  const unknown = { unit: "another", run: "r1" };
  await expect(process.advanceAuthorization.check(unknown)).rejects.toThrow("never a Work another");
  await expect(process.workAuthorization.forRunEffect(unknown)).rejects.toThrow("another");
});
