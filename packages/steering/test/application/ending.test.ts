import { sampleChange } from "@factory/engineering/api-test/change-situation";
import { sampleRisk } from "@factory/engineering/api-test/preservation-risk";
import { sampleReadiness } from "@factory/engineering/api-test/readiness-situation";
import { describe, expect, test } from "vitest";
import { runEnded } from "../../src/domain/work/events.ts";
import { over } from "../runs.ts";
import { at } from "./installation.ts";
import {
  elsewhere,
  inconclusive,
  linked,
  merged,
  type Place,
  published,
  undetermined,
} from "./linked.ts";

const wasRemoved = "**Trabalho w1 cancelado**\n\nA label `ready-for-agent` foi retirada.\n\n";

describe("the merge closes the ticket", () => {
  test.for<[string, (place: Place) => Promise<void>]>([
    ["and it is read at once", async () => {}],
    [
      "and GitHub does not say of the pull request for a while",
      async (place) => {
        place.show(1, inconclusive);
        await place.go(10);
        expect(place.w(1)).toMatchObject({
          status: "active",
          restrictions: [{ code: "checking-integration" }],
          failed: { step: "integration", failures: 3, code: "inconclusive" },
        });
      },
    ],
  ])("the Work is delivered, and not canceled: %s", async ([, wait]) => {
    const place = await published();
    place.issue.isOpen = false;
    await wait(place);
    place.show(1, merged);
    await place.go(17);
    await place.expectOver();
    expect(place.w(1).outcome).toEqual({
      kind: "delivered",
      cause: { code: "integrated", text: "o PR #7 foi integrado em `main`" },
    });
    expect(place.said()).toEqual([]);
    // It was closed already.
    expect(place.tracker.written.map(({ what }) => what)).not.toContain("close");
  });
});

test("a person closes the ticket: the pull request is read, the agent stops, and only then the Work is canceled", async () => {
  const place = await published(false);
  place.issue.isOpen = false;
  const order: string[] = [];
  place.during.after = async ({ name, request }) => {
    if (name === "pullRequestIntegration.read") order.push(`read, ${place.w(1).status}`);
    if (name === "runControl.setLevel") order.push(String(request["level"]));
  };
  await place.go(2);
  expect(order).toEqual(["suspended", "read, active", "ended", "read, ending"]);
  await place.expectOver();
  expect(place.said()).toEqual([
    `**Trabalho w1 cancelado**

O Ticket foi fechado.

- O PR #7 e a branch \`factory/41-00000001\` ficam no GitHub. A Factory não cuida mais deles. Se o PR for integrado, o Ticket conta como entregue.
- Para recomeçar: reabra o Ticket, feche o PR #7 e ponha a label \`ready-for-agent\` de novo.`,
  ]);
});

test("the agent stops while the pull request is read: what was read before that does not count as the last reading", async () => {
  const place = await published(false);
  const run = place.openRun()!;
  place.issue.isOpen = false;
  let reads = 0;
  place.during.after = async ({ name }) => {
    if (name !== "pullRequestIntegration.read" || (reads += 1) > 1) return;
    // It was open when GitHub answered.
    place.endRun(run, "ended");
    await place.rest();
    place.engineering.pullRequestIntegration.kept.set(place.works()[0]!.unit, merged);
  };
  await place.go(2);
  expect(reads).toBe(2);
  expect(place.w(1).outcome!.kind).toBe("delivered");
});

test("merged into another branch is not a delivery: the Work goes on until somebody cancels it", async () => {
  const place = await published();
  place.show(1, elsewhere);
  await place.go(90);
  expect(place.w(1)).toMatchObject({
    status: "active",
    integration: { pullRequest: 7, branch: "release/2.x" },
  });
  await place.unlabel();
  await place.expectOver();
  expect(place.said()).toEqual([
    `${wasRemoved}- O PR #7 foi integrado em \`release/2.x\`, e não em \`main\`. Não conta como entrega.
- Para recomeçar: ponha a label \`ready-for-agent\` de novo.`,
  ]);
  // What is not in the target does not keep another one from entering.
  place.label();
  // Where it went does not change: nobody asks GitHub again.
  expect((await place.readingsIn(2)).ofPullRequests).toEqual([]);
  expect(place.w(2).status).toBe("active");
});

test.for<[string, (place: Place) => unknown]>([
  ["by the CLI, with the ticket closed by the merge", ({ cancel }) => cancel()],
  ["by the label", ({ issue }) => void (issue.labels = [])],
])(
  "canceled %s, and nobody can say where the pull request was merged: the Work ends in half an hour",
  async ([how, give]) => {
    const place = await published();
    place.issue.isOpen = how === "by the label";
    place.show(1, undetermined);
    await place.go(60);
    expect(place.w(1).status).toBe("active");
    await give(place);
    const from = place.calls.length;
    await place.go(28);
    expect(place.w(1)).toMatchObject({ status: "ending", failed: { failures: 4 } });
    await place.go(3);
    await place.expectOver();
    const reads = place.calls
      .slice(from)
      .filter(({ name }) => name === "pullRequestIntegration.read");
    expect(reads).toHaveLength(5);
    expect(place.said()[0])
      .toContain(`- O PR #7 foi integrado, e a Factory não conseguiu confirmar em que branch.
- Para uma demanda nova, abra outro Ticket.`);

    // Somebody finds out in the end.
    place.show(1, merged);
    await place.go(2);
    expect(place.w(1).outcome!.kind).toBe("delivered");
    expect(place.issue.isOpen).toBe(false);
  },
);

test.for(["closed the ticket", "canceled the Work"])(
  "the clock goes back an hour while GitHub does not answer, and somebody %s: the readings still wait for one another",
  async (how) => {
    const place = await published();
    place.show(1, inconclusive);
    if (how === "closed the ticket") place.issue.isOpen = false;
    else await place.cancel();
    await place.go(1);
    place.clock.set(at("09:00:00"));
    const { ofPullRequests } = await place.readingsIn(12);
    expect(ofPullRequests).toHaveLength(2);
    expect(place.w(1).status).not.toBe("ended");
  },
);

test("the first one is merged during the second: it is delivered, the second stops and is canceled, and the issue is closed once", async () => {
  const place = await published();
  await place.unlabel();
  place.show(1, { kind: "closed" });
  place.label();
  await place.go(2);
  const run = place.openRun()!;
  expect(place.w(2)).toMatchObject({ status: "active", currentRun: { run } });
  // Somebody opens it again, and merges it. That closes the ticket.
  place.show(1, { kind: "open" });
  place.show(1, merged);
  place.issue.isOpen = false;
  let closed = 0;
  /** What should not happen: the second one ends with its run going on, or is read for before the ticket hears of the delivery. */
  const wrong: unknown[] = [];
  place.during.after = async ({ name, request }) => {
    const { kind } = (request["write"] ?? {}) as { kind?: string };
    if (name === "tracker.send" && kind === "close") closed += 1;
    if (place.w(1).outcome!.kind === "delivered" && place.ticket().delivered === null)
      wrong.push(...place.process().plan(`integration/${place.id}`).due);
    if (place.openRun() === run && place.w(2).status === "ended") wrong.push(name);
  };
  await place.go(3);
  await place.expectOver();
  expect(place.w(1).outcome!.kind).toBe("delivered");
  expect(place.w(2).outcome).toEqual({
    kind: "canceled",
    cause: {
      code: "delivered-elsewhere",
      text: "o PR de w1 foi integrado, e o Ticket conta como entregue",
    },
  });
  expect(place.said().at(-1)).toBe(`**Trabalho w2 cancelado**

O PR https://github.com/acme/shop/pull/7, do Trabalho w1, foi integrado, e o Ticket conta como entregue.

- Nenhum código foi guardado.
- Para uma demanda nova, abra outro Ticket.`);
  // The merge had closed it.
  expect([closed, wrong]).toEqual([0, []]);
  expect(place.ticket().hadToClose).toBe(true);
});

test("nobody knows yet where the first one was merged: the second waits, and does not hear that only the ticket was closed", async () => {
  const place = await published();
  await place.unlabel();
  place.show(1, { kind: "closed" });
  place.label();
  await place.go(2);
  place.show(1, undetermined);
  place.issue.isOpen = false;
  await place.go(5);
  expect(place.w(2)).toMatchObject({ status: "active", closing: { code: "ticket-closed" } });
  place.show(1, merged);
  await place.go(8);
  await place.expectOver();
  expect(place.w(2).outcome!.cause.code).toBe("delivered-elsewhere");
});

test("Engineering tells of the merge right before the reading: there is nothing left to read", async () => {
  const place = await published();
  const { unit } = place.works()[0]!;
  await place.cancel();
  const reading = place.process().plan(`integration/${place.id}`).due[0]!;
  place.during.after = async () => {
    place.during.after = async () => {};
    await place.process().observedIntegration.integrated({ unit, pullRequest: 7 });
  };
  const from = place.calls.length;
  expect(await reading.run(new AbortController().signal)).toBeUndefined();
  expect(place.calls.slice(from).map(({ name }) => name)).toEqual(["operatingCondition.check"]);
  await place.go(2);
  const delivered = { status: "ended", outcome: { kind: "delivered" }, debts: { queue: [] } };
  expect(place.w(1)).toMatchObject(delivered);
});

test("the Work ends while it is evaluated, and who was asked breaks: it is nobody's defect any more", async () => {
  const place = await published();
  const { unit } = place.works()[0]!;
  place.process().tell(unit);
  const [operation] = place.process().plan(`work/${unit}`).due;
  place.during.after = async ({ name }) => {
    if (name !== "read changeSituation") return;
    place.during.after = async () => {};
    await place.cancel();
    await place.rest();
    throw new Error("it broke");
  };
  expect(await operation!.run(new AbortController().signal)).toBeUndefined();
  await place.go(2);
  await place.expectOver();
});

test("the label that a person puts back while the Factory still removes it opens nothing, until the removal is confirmed", async () => {
  const place = await published();
  place.tracker.fates.push("not-sent", "not-sent");
  await place.cancel();
  await place.rest();
  expect(place.ticket()).toMatchObject({ open: null });
  place.show(1, { kind: "closed" });
  expect(place.issue.labels).toHaveLength(1);
  const before = place.works().length;
  place.issue.labels = [];
  place.label();
  await place.go(1);
  expect(place.works()).toHaveLength(before);
  await place.go(2);
  expect(place.issue.labels).toEqual([]);
  expect(place.works()).toHaveLength(before);
  place.label();
  await place.go(1);
  expect(place.works()).toHaveLength(before + 1);
});

describe("a Work that Engineering was asked for, and did not answer", () => {
  test.for<[string, Partial<Record<"kind" | "branch" | "reason", string>>, hasEnd: boolean]>([
    ["has it", { kind: "registered", branch: "b" }, true],
    ["has it with another content", { kind: "conflict" }, true],
    ["does not have it", { kind: "name-taken" }, false],
  ])("is canceled: Engineering is asked again, and %s", async ([, answer, hasEnd]) => {
    const place = await linked();
    const { workUnits } = place.engineering;
    const register = workUnits.register.bind(workUnits);
    const asked: object[] = [];
    workUnits.register = async (request) => {
      asked.push(request);
      if (asked.length === 1) throw new Error("it broke");
      await register(request);
      return answer as Awaited<ReturnType<typeof register>>;
    };
    place.label();
    await expect(place.go(1)).rejects.toThrow("it broke");
    await place.cancel();
    await place.go(2);
    expect(asked).toEqual([asked[0], asked[0]]);
    const [{ unit, work }] = place.works() as [ReturnType<typeof place.works>[0]];
    expect(work).toMatchObject({ status: "ended", debts: { queue: [] } });
    expect(workUnits.endOf(unit) !== null).toBe(hasEnd);
    expect(place.issue.comments.at(-1)!.body).toContain("- Nenhum código foi guardado.");
  });
});

describe("the ticket is told how the Work ended", () => {
  const silent = { code: "sandbox-silent", text: "o ambiente não responde" };
  const instant = "2026-12-26T10:00:00.000Z";
  const episode = { episode: "e1", openedAt: instant, lastTriedAt: instant, cause: silent };
  const part =
    "- Parte do código feito está guardada na Instalação. Quem a administra pode exportá-la.\n";
  const atRisk = `${part}- A Factory não conseguiu guardar o último trabalho do agente. Ele ainda está na Instalação, e quem a administra decide o que fazer com ele.\n`;
  test.for([
    ["nobody opened an episode yet", { episodes: [] }, { episode: null }, atRisk],
    ["there is an episode", { episodes: [episode] }, { episode: "e1" }, atRisk],
    [
      "something was lost before",
      { losses: [{ at: instant, cause: silent, lost: [], dataMissing: true }] },
      null,
      part,
    ],
  ] as const)(
    "not all that the agent did was saved: the Work ends, and the team knows it, when %s",
    async ([, change, left, lines]) => {
      const place = await published(false);
      const { unit, work } = place.works()[0]!;
      const { run } = work.currentRun!;
      place.execution.workRuns.final.add(run);
      const { changeSituation, preservationRisk } = place.engineering;
      changeSituation.kept.set(unit, sampleChange({ pullRequest: null, ...change }));
      preservationRisk.episodes.set("e1", { unit, risk: sampleRisk(), isOpen: true });
      const retained = left && { allocation: "one", cause: silent, ...left };
      place.kept.works.set(unit, runEnded(work, { run, number: 3 }, over, { retained }));
      await place.unlabel();
      const restart = "- Para recomeçar: ponha a label `ready-for-agent` de novo.";
      expect(place.said()).toEqual([`${wasRemoved}${lines}${restart}`]);
    },
  );

  test("while Engineering cannot read its record, the team reads nothing, and the ticket does not open another", async () => {
    const place = await published();
    const { kept } = place.engineering.changeSituation;
    const { unit } = place.works()[0]!;
    const change = kept.get(unit)!;
    place.issue.labels = [];
    place.during.after = async ({ name }) => {
      // The last thing that it hears before the ticket hears of the end.
      if (name === "pullRequestActs.informWorkBlock") kept.set(unit, "unreadable");
    };
    await expect(place.go(1)).rejects.toThrow(
      `Engineering cannot read its record of the unit ${unit}`,
    );
    expect(place.ticket().open).not.toBeNull();
    place.during.after = async () => {};
    kept.set(unit, change);
    await place.go(1);
    await place.expectOver();
  });

  test("Engineering saw the merge right after the end, and did not tell it yet: nobody reads that it was canceled", async () => {
    const place = await published();
    const { unit } = place.works()[0]!;
    place.issue.labels = [];
    const { kept } = place.engineering.readinessSituation;
    const before = kept.get(unit) as Exclude<ReturnType<typeof kept.get>, "unreadable" | undefined>;
    place.during.after = async ({ name }) => {
      if (name === "pullRequestIntegration.read")
        kept.set(unit, { ...before, state: "integrated", integration: merged });
    };
    await place.go(1);
    expect(place.w(1)).toMatchObject({
      status: "ended",
      outcome: { kind: "canceled" },
      debts: { queue: [{ kind: "outcome" }] },
    });
    expect(place.said()).toEqual([]);
    await place.process().observedIntegration.integrated({ unit, pullRequest: 7 });
    await place.go(1);
    expect(place.ticket().delivered).toMatchObject({ cycle: 1 });
    expect(place.said()).toEqual([]);
  });

  test("a ticket that was transferred hears nothing, and the Work ends all the same", async () => {
    const place = await published();
    place.issue.fate = "transferred";
    place.tracker.written.length = 0;
    await place.go(3);
    expect(place.w(1)).toMatchObject({
      status: "ended",
      outcome: { cause: { code: "out-of-source" } },
      debts: { queue: [] },
    });
    expect(place.ticket()).toMatchObject({ open: null, effects: [] });
    expect(place.tracker.written).toEqual([]);
  });

  test("the request that the Factory kept stays after the end", async () => {
    const place = await published();
    const [digest] = place.files.keys();
    await place.unlabel();
    await place.expectOver();
    await place.create().recover();
    expect([...place.files.keys()]).toEqual([digest]);
    expect(place.w(1).request).toBe(digest);
  });
});

test("while the Installation stops nobody reads a pull request, and a Work that was canceled waits for the next start", async () => {
  const place = await published();
  await place.cancel();
  place.operatingCondition.isStopping = true;
  expect((await place.readingsIn(3)).ofPullRequests).toEqual([]);
  expect(place.w(1).status).toBe("ending");
  place.operatingCondition.isStopping = false;
  await place.go(2);
  await place.expectOver();
});

test("Engineering says that it was merged, and cannot say which pull request it is: the reading says nothing", async () => {
  const place = await published();
  const { kept } = place.engineering.changeSituation;
  const { unit } = place.works()[0]!;
  await place.cancel();
  place.engineering.pullRequestIntegration.kept.set(unit, merged);
  const change = kept.get(unit)!;
  for (const other of ["unreadable", sampleChange({ pullRequest: null })] as const) {
    kept.set(unit, other);
    await place.go(3);
  }
  expect(place.w(1)).toMatchObject({ status: "ending", failed: { code: "inconclusive" } });
  kept.set(unit, change);
  await place.go(5);
  expect(place.w(1)).toMatchObject({ status: "ended", outcome: { kind: "delivered" } });
});

test("the last reading is the first to say that it went to another branch: the team reads which one", async () => {
  const place = await published();
  await place.cancel();
  const { unit } = place.works()[0]!;
  place.engineering.pullRequestIntegration.kept.set(unit, elsewhere);
  const { kept } = place.engineering.readinessSituation;
  kept.set(unit, sampleReadiness({ state: "integrated", integration: elsewhere }));
  await place.go(2);
  expect(place.w(1)).toMatchObject({
    status: "ended",
    integration: { pullRequest: 7, branch: "release/2.x" },
  });
  expect(place.said()[0]).toContain("foi integrado em `release/2.x`, e não em `main`");
});

test("with a damaged record of another Work of the ticket, its end waits as for a reading that does not come", async () => {
  const place = await published();
  await place.unlabel();
  place.show(1, { kind: "closed" });
  place.label();
  await place.go(2);
  place.kept.damaged.add(`work/${place.works()[0]!.unit}`);
  place.publish();
  await place.go(1);
  await place.cancel();
  await place.go(3);
  const reason = expect.stringContaining(`the Work ${place.works()[0]!.unit} cannot be read`);
  expect(place.w(2)).toMatchObject({ status: "ending", failed: { step: "integration", reason } });
  await place.go(28);
  expect(place.w(2)).toMatchObject({ status: "ended", outcome: { kind: "canceled" } });
});

test.for<[string, () => Promise<never>]>([
  ["breaks", () => Promise.reject(new Error("it closed"))],
  ["never answers", () => new Promise(() => {})],
])("a stop of the process cuts the reading, which %s, and it does not count", async ([, read]) => {
  const place = await published();
  const { pullRequestIntegration } = place.engineering;
  pullRequestIntegration.read = () => {
    place.process().stopping.abort();
    return read();
  };
  await expect(place.unlabel()).rejects.toThrow("something is always due");
  expect(place.w(1)).toMatchObject({ status: "ending", failed: null });
});
