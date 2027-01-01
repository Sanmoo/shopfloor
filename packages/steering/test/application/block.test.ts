import { sampleStop } from "@factory/execution/api-test/run-events";
import { expect, test } from "vitest";
import { linked, type Linked, merged, published } from "./linked.ts";

const textOf = ({ engineering, works }: Pick<Linked, "engineering" | "works">, cycle = 1) => {
  const { unit } = works().find(({ work }) => work.cycle === cycle)!;
  return engineering.pullRequestActs.kept.get(unit)?.text;
};
const head = "**Trabalho w1** do Ticket acme/a#41 (pedido R1)";
const stateOf = (place: Pick<Linked, "engineering" | "works">) =>
  /\*\*Estado:\*\* (.*) \(desde/.exec(textOf(place)!)![1];

test("Engineering hears of the Work after it has the unit, and before the run begins", async () => {
  const place = await linked();
  place.label();
  await place.go(2);
  const names = place.calls.map(({ name }) => name);
  const order = ["workUnits.register", "pullRequestActs.informWorkBlock", "workRuns.implement"];
  expect(names.filter((name) => order.includes(name)).slice(0, 3)).toEqual(order);
  expect(textOf(place)!.startsWith(head)).toBe(true);
  expect(stateOf(place)).toBe("em execução");
});

test("it says each state of the Work, and the notices with their comments, and nothing twice", async () => {
  const place = await linked();
  // A word of somebody, which goes nowhere else.
  place.issue.title = "palavra marcada";
  place.issue.body = "palavra marcada";
  place.label();
  await place.go(2);
  const stop = sampleStop("attempts-exhausted");
  place.stop(stop);
  await place.go(2);
  const [, comment] = place.issue.comments;
  const url = `https://github.com/acme/a#41#issuecomment-${comment!.id}`;
  expect(textOf(place)).toContain(`- [a1](${url}): A atividade \`build\` falhou 3 vezes.`);
  expect(textOf(place)).toContain("  `factory ticket 'acme/a#41' a1 resume`");
  const informed = () =>
    place.calls.filter(({ name }) => name === "pullRequestActs.informWorkBlock").length;
  const before = informed();
  await place.go(5);
  expect(informed()).toBe(before);

  place.resolve(stop.stop);
  await place.go(1);
  expect(textOf(place)).not.toContain("a1");
  await place.give("interrupt");
  await place.go(1);
  expect(stateOf(place)).toBe("interrompido");
  await place.give("limit cost 77");
  await place.go(1);
  expect(JSON.stringify([...place.engineering.pullRequestActs.kept])).not.toMatch(/marcada|77/);
});

test("the last one comes before the end of the unit, and a merge after it has one more", async () => {
  const place = await published();
  await place.unlabel();
  expect(stateOf(place)).toBe("cancelado: a Factory não cuida mais deste Trabalho");
  const names = place.calls.map(({ name }) => name);
  expect(names.lastIndexOf("pullRequestActs.informWorkBlock")).toBeLessThan(
    names.indexOf("workUnits.end"),
  );
  place.show(1, merged);
  // The entry reads what the canceled ones left.
  place.label();
  await place.go(3);
  expect(stateOf(place)).toBe("entregue");
  await place.expectOver();
});

test("the notices go from the oldest to the newest, and leave as soon as the Work is about to end", async () => {
  const place = await linked();
  place.label();
  await place.go(2);
  const { unit, work } = place.works()[0]!;
  place.kept.works.set(unit, { ...work, requestLostSince: "2026-12-26T10:00:00.000Z" });
  await place.go(1);
  place.stop(sampleStop("attempts-exhausted"));
  await place.go(2);
  expect([...textOf(place)!.matchAll(/- \[(a\d)\]/g)].map(([, name]) => name)).toEqual([
    "a1",
    "a2",
  ]);
  // The agent takes long to stop.
  place.execution.runControl.setLevel = async () => ({ kind: "set" });
  await place.give("cancel");
  await place.go(1);
  expect(stateOf(place)).toBe("cancelando");
  expect(textOf(place)).not.toContain("a1");
});

test("one that Engineering does not take any more is not owed, and one in the wrong form is a defect", async () => {
  const place = await published();
  const { engineering, works, process } = place;
  const { unit } = works()[0]!;
  const signal = new AbortController().signal;
  const { kept } = place;
  const change = () => kept.works.set(unit, { ...kept.works.get(unit)!, block: "before" });
  engineering.pullRequestActs.ended.add(unit);
  change();
  process().controlNow(unit);
  await process().pay(unit, "engineering", signal);
  expect(kept.works.get(unit)!.debts.queue).toEqual([]);

  engineering.pullRequestActs.informWorkBlock = async () => ({ kind: "too-long" });
  change();
  process().controlNow(unit);
  await expect(process().pay(unit, "engineering", signal)).rejects.toThrow(
    `Engineering did not take the block of the Work ${unit}: too-long`,
  );
  expect(kept.works.get(unit)!.debts.queue).toMatchObject([{ kind: "block" }]);
});

test("a canceled Work says which notices do not count any more, of the ones that somebody may have read", async () => {
  const place = await published(false);
  const { stop, go, unlabel, said, tracker, give } = place;
  await give("limit minutes 900");
  const first = sampleStop("attempts-exhausted");
  stop(first);
  stop({ ...sampleStop("process-unreadable") });
  await go(2);
  // This one never leaves, and has the last number.
  tracker.fates.push("refused");
  stop(sampleStop("access-blocked"));
  await go(2);
  expect(place.ticket().notices.open.map(({ number }) => number)).toEqual([1, 2, 3]);
  await unlabel();
  await go(3);
  expect(said()[0]).toContain("\n- Estes Avisos não valem mais: a1, a2.\n");
});
