import { sampleChange } from "@factory/engineering/api-test/change-situation";
import { describe, expect, test } from "vitest";
import {
  elsewhere,
  inconclusive,
  type Linked,
  linked,
  merged,
  type Place,
  published,
  undetermined,
} from "./linked.ts";

const refusalsOf = ({ ticket }: Linked) =>
  ticket().evaluation?.refusals.map(({ code }) => code) ?? [];

/** The first Work is, after it was canceled, and with the label there again. Nobody enters any more, also if somebody opens the ticket again. */
async function expectDelivered(place: Place) {
  await place.go(2);
  expect(place.w(1)).toMatchObject({ outcome: { kind: "delivered" }, debts: { queue: [] } });
  expect(place.issue.isOpen).toBe(false);
  place.issue.isOpen = true;
  await place.go(1);
  expect(refusalsOf(place)).toEqual(["already-delivered"]);
  expect(place.works()).toHaveLength(1);
}

test("nobody knows where the pull request was merged when the first Work ended: a label hears it, until somebody finds out", async () => {
  const place = await published();
  place.show(1, undetermined);
  await place.cancel();
  await place.go(31);
  expect(place.w(1)).toMatchObject({ status: "ended", outcome: { kind: "canceled" } });
  place.label();
  await place.go(2);
  expect(refusalsOf(place)).toEqual(["previous-integration-unknown"]);
  place.show(1, merged);
  await expectDelivered(place);
});

test("a label that comes back while Engineering may still find out waits, and then enters or not", async () => {
  const expectAnother = async (place: Place) => {
    await place.go(2);
    expect(place.works()).toHaveLength(2);
  };
  for (const [end, conclude] of [
    [elsewhere, expectAnother],
    [merged, expectDelivered],
  ] as const) {
    const place = await published();
    await place.unlabel();
    place.label();
    place.show(1, undetermined);
    await place.go(20);
    expect(place.ticket().evaluation).toMatchObject({
      refusals: [],
      waits: {
        code: "integration-undetermined",
        text: "a Factory confere se o PR de w1 foi integrado",
      },
    });
    place.show(1, end);
    await conclude(place);
  }
});

describe("what other Works left in a ticket that asks to enter", () => {
  test("two open pull requests: one reading of both in each cycle, and nothing else, until they are closed", async () => {
    const place = await published();
    await place.unlabel();
    place.show(1, { kind: "closed" });
    place.label();
    await place.go(2);
    place.publish();
    await place.go(2);
    await place.unlabel();
    place.show(1, { kind: "open" });
    place.label();
    expect((await place.readingsIn(1)).ofTicket).toBe(1);
    expect(refusalsOf(place)).toEqual(["previous-pr-open", "previous-pr-open"]);
    const { since } = place.ticket().evaluation!.refusals[0]!;
    expect(await place.readingsIn(5)).toEqual({ ofPullRequests: [2, 2, 2, 2, 2], ofTicket: 0 });
    expect(place.ticket().evaluation!.refusals[0]!.since).toBe(since);
    // What changed in the ticket is read, and comes before.
    place.issue.subIssues = 1;
    await place.go(1);
    expect(refusalsOf(place)).toEqual(["has-sub-issues"]);
    place.issue.subIssues = 0;
    await place.go(1);

    place.show(1, { kind: "closed" });
    await place.go(1);
    expect(refusalsOf(place)).toEqual(["previous-pr-open"]);
    place.show(2, { kind: "closed" });
    await place.go(1);
    expect(place.w(3).status).toBe("active");
  });

  test.for(["pullRequestIntegration", "changeSituation"] as const)(
    "a Work that left nothing does not hold another one, and a stop during %s cuts the evaluation",
    async (subject) => {
      const place = await linked();
      place.label();
      await place.go(2);
      place.issue.labels = [];
      await place.go(2);
      place.label();
      const asked = place.engineering[subject] as { read: (request: never) => Promise<unknown> };
      const { read } = asked;
      asked.read = (request) => {
        place.process().stopping.abort();
        return read(request);
      };
      await expect(place.go(1)).rejects.toThrow("something is always due");
      expect(place.ticket().evaluation).toBeNull();
      asked.read = read;
      place.restart();
      await place.go(2);
      expect(place.works()).toHaveLength(2);
    },
  );

  test("a Work that ended in the queue left nothing, and nobody asks Engineering for it", async () => {
    const place = await linked();
    place.resources.slots.limit = 0;
    place.label();
    await place.go(2);
    place.issue.labels = [];
    await place.go(2);
    place.label();
    await place.go(2);
    expect(place.works().map(({ work }) => work.status)).toEqual(["ended", "active"]);
    const asked = place.calls.map(({ name }) => name);
    expect(asked).not.toContain("pullRequestIntegration.read");
    expect(asked).not.toContain("workUnits.end");
  });

  test("the pull request is merged while the refusal waits: the Work that was canceled is delivered", async () => {
    const place = await published();
    await place.unlabel();
    expect(place.w(1).outcome!.kind).toBe("canceled");
    place.label();
    await place.go(1);
    place.show(1, merged);
    await expectDelivered(place);
  });

  test("a sending without an answer refuses, and a reading that says nothing is tried again later", async () => {
    const place = await published();
    await place.unlabel();
    place.show(1, { kind: "closed" });
    const { kept } = place.engineering.changeSituation;
    const { unit } = place.works()[0]!;
    const pending = { effect: "one", since: "x", nextAt: null, lastCheckedAt: null } as const;
    kept.set(unit, sampleChange({ effects: [{ ...pending, type: "branch" }] }));
    place.label();
    await place.go(1);
    expect(refusalsOf(place)).toEqual(["previous-publish-uncertain"]);
    const damaged = "a Factory não conseguiu ler o que o Trabalho w1 deixou; nova tentativa em ";
    for (const [text, spoil] of [
      ["a leitura do Ticket falhou; nova tentativa em ", () => place.show(1, inconclusive)],
      // Engineering says the same of GitHub and of a damaged record.
      [damaged, () => kept.set(unit, "unreadable")],
      [damaged, () => place.kept.damaged.add(`work/${unit}`)],
    ] as const) {
      spoil();
      await place.go(16);
      expect(place.ticket().evaluation).toMatchObject({
        refusals: [{ code: "previous-publish-uncertain" }],
        waits: { code: "reading-failed", text: expect.stringContaining(text) },
      });
    }
    expect(place.notRead[0]).toEqual([
      place.id,
      `Error: the record of the Work ${unit} cannot be read`,
    ]);
    place.kept.damaged.clear();
    kept.set(unit, sampleChange());
    place.show(1, { kind: "closed" });
    await place.go(16);
    expect(place.works()).toHaveLength(2);
  });

  test("Engineering tells that the first one was merged right before another enters: nobody enters", async () => {
    const place = await published();
    await place.unlabel();
    place.show(1, { kind: "closed" });
    place.label();
    const { unit } = place.works()[0]!;
    place.during.after = async ({ name }) => {
      // The pull request was already read.
      if (name !== "read changeSituation") return;
      place.during.after = async () => {};
      await place.process().observedIntegration.integrated({ unit, pullRequest: 7 });
    };
    await expectDelivered(place);
    expect(place.issue.comments.filter(({ body }) => body.includes("factory:claim"))).toHaveLength(
      1,
    );
  });
});
