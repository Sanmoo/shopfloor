import { recordsClosureContractTests } from "@factory/administration/api-test/records-closure";
import { expect, test, type TestContext } from "vitest";
import { reasonOf } from "../../src/domain/reason.ts";
import { damage, offered, owner, resourcesFor, s1 } from "./resources.ts";

const reason = "it only reads its own records, and a database that cannot be read is a defect";
const action = "Inicie o Controlador: ele termina o que falta.";
const unconfirmed = reasonOf("cessation-unconfirmed").text;
const items = [{ name: "docs", purpose: "mcp", reference: null, destination: "docs" }] as const;

/** W1 has a sandbox, and an agent of it has an access. */
async function working(t: TestContext) {
  const place = await offered(t);
  await place.module.accessGrants.grant({ id: "g1", owner, items, restrictions: [] });
  return place;
}

recordsClosureContractTests(
  "real",
  async (t) => {
    const { clock, open } = resourcesFor(t);
    return {
      // It is asked with the Controller stopped.
      async open() {
        await open();
        return (await open("cli")).recordsClosure;
      },
      async begin() {
        await (await open()).slots.request(s1);
      },
      async end() {
        await (await open()).slots.end(s1);
        await clock.advance(0);
      },
      leaveUnpublished: null,
      cannotRead: async () => {},
    };
  },
  { check: { inconclusive: reason } },
);

test("each thing that is not over is said, with what it misses, and a machine that only stopped is not one", async (t) => {
  const { module, resource, clock, world } = await working(t);
  const pending = async () => {
    const answer = await module.recordsClosure.check();
    return answer.kind === "pending" ? answer.items : answer;
  };
  const both = `${reasonOf("use-open").text} ${reasonOf("preservation-open").text}`;
  const grant = {
    subject: "Concessão g1",
    cause: "Um processo de agente ainda pode usar credenciais.",
    action,
  };
  expect(await pending()).toEqual([
    { subject: `Recurso ${resource}`, cause: both, action },
    { subject: "Vaga s1", cause: both, action },
    grant,
  ]);

  world.end = "only stops";
  await module.sandboxes.releaseUse({ resource });
  await module.sandboxPreservation.release({ resource });
  await clock.advance(10_000);
  const slot = { subject: "Vaga s1", cause: "Um Trabalho ainda a ocupa.", action };
  expect(await pending()).toEqual([slot, grant]);

  await module.accessGrants.end({ id: "g1" });
  await module.slots.end(s1);
  expect(await pending()).toEqual({ kind: "nothing-pending", unpublished: [] });
  expect(world.instances.get("i-1")!.state).toBe("stopped");
});

test("what was open when its record was damaged still holds the stop, and the records", async (t) => {
  const place = await working(t);
  const { module, resource } = place;
  damage(t, place, "resources");
  damage(t, place, "grants");
  const acting = [
    { subject: `Recurso ${resource}`, cause: unconfirmed },
    { subject: "Concessão g1" },
  ];
  expect(await module.safeStop.check()).toMatchObject({ items: acting });
  const [sandbox, grant] = acting;
  const slot = { subject: "Vaga s1", cause: unconfirmed };
  expect(await module.recordsClosure.check()).toMatchObject({ items: [sandbox, slot, grant] });
});

test("what was over when its record was damaged holds nothing", async (t) => {
  const place = await working(t);
  const { module, clock } = place;
  await module.accessGrants.end({ id: "g1" });
  await module.slots.end(s1);
  await clock.advance(10_000);
  damage(t, place, "resources");
  damage(t, place, "grants");
  expect(await module.safeStop.check()).toEqual({ kind: "confirmed" });
  expect((await module.recordsClosure.check()).kind).toBe("nothing-pending");
});
