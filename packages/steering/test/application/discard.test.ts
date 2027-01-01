import type { sampleRisk } from "@factory/engineering/api-test/preservation-risk";
import { sampleStop } from "@factory/execution/api-test/run-events";
import { describe, expect, test } from "vitest";
import { linked } from "./linked.ts";

const line = "factory ticket 'acme/a#41'";
const nothing = {
  kind: "refused",
  code: "ref-closed",
  text: "Não há progresso em risco para descartar. Nada foi descartado agora.",
  next: null,
};
const working = {
  kind: "refused",
  code: "discard-not-possible",
  text: "A atividade ainda está em curso. Espere ela parar.",
  next: null,
};

/** What `w1` did cannot be saved, and the ticket says so in `a1`. */
async function failed(risk: Parameters<typeof sampleRisk>[0] = {}) {
  const place = await linked();
  place.label();
  await place.go(2);
  const episode = place.fail(risk);
  await place.go(1);
  const { engineering, kept, works } = place;
  const known = engineering.preservationRisk.episodes.get(episode)!;
  return {
    ...place,
    episode,
    work: (cycle = 1) => works()[cycle - 1]!.work,
    /** What came of the last command, after so many minutes. */
    heard: async (minutes = 2) => {
      await place.go(minutes);
      return kept.replies.get(`1-c${place.asked.length}`);
    },
    /** What the loop does next for the only command that others have to carry out. */
    advance: (): Promise<unknown> => {
      const mine = place.process();
      const object = mine.objects().find((each) => each.startsWith("command/"))!;
      return mine.plan(object).due[0]!.run(mine.stopping.signal);
    },
    /** From now on. */
    say: (other: Partial<ReturnType<typeof sampleRisk>>) => Object.assign(known.risk, other),
    losses: () => {
      const change = engineering.changeSituation.kept.get(works()[0]!.unit);
      return change === "unreadable" ? [] : change!.losses;
    },
    /** The team reads what would be lost, and gives the act again with its code. `act`: `a1 discard`. */
    accept: async (act: string) => {
      await place.give(act);
      await place.go(1);
      const { next } = kept.replies.get(`1-c${place.asked.length}`) as { readonly next: string };
      expect(next).toMatch(new RegExp(`^${line} ${act} [0-9a-f]{6}$`));
      await place.give(next.slice(line.length + 1));
    },
  };
}
type Failed = Awaited<ReturnType<typeof failed>>;
/** The same, and the team canceled the Work after that. */
async function retained(risk: Parameters<typeof sampleRisk>[0] = {}) {
  const place = await failed(risk);
  await place.cancel();
  await place.go(2);
  expect(place.work().status).toBe("ended");
  return place;
}
const commits = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    commit: String(index).padStart(7, "0").padEnd(40, "a"),
    subject: "",
  }));
const shownOf = (count: number) => commits(count).map(({ commit }) => `\`${commit.slice(0, 7)}\``);

describe("what a notice says", () => {
  test("without the code, the team reads what would be lost; with it, the run goes on without that", async () => {
    const { give, heard, losses, work, stops, ticket } = await failed();
    await give("a1 discard");
    const shown = {
      kind: "refused",
      code: "discard-to-confirm",
      text: "Isto se perde:\n- `c3d4e5f` `ajusta o parser`\nO Trabalho continua do começo.\nPara aceitar, repita com o código 64b23e.",
      next: `${line} a1 discard 64b23e`,
    };
    expect(await heard()).toEqual(shown);
    await give("a1 discard 123456");
    expect(await heard()).toEqual(shown);
    expect([losses(), work().discards]).toEqual([[], []]);

    await give("a1 discard 64b23e");
    expect(await heard()).toEqual({
      kind: "accepted",
      text: "a1 resolvido. Perda aceita: `c3d4e5f` `ajusta o parser`. O Trabalho continua do começo. Estado: em execução.",
    });
    expect(losses()).toHaveLength(1);
    const loss = { commits: ["`c3d4e5f` `ajusta o parser`"], dataMissing: false, safePoint: null };
    expect(work().discards).toMatchObject([{ act: "1-c3", episode: "e1", by: "ana", loss }]);
    expect([stops(), ticket().notices.open]).toEqual([[], []]);
  });

  test("there may be more now, and nothing else changed: the old code is not enough", async () => {
    const { give, heard, say, losses } = await failed({ safePoint: "a1b2c3d".padEnd(40, "0") });
    await give("a1 discard");
    const first = (await heard()) as { readonly next: string };
    say({ dataMissing: true });
    await give(first.next.slice(line.length + 1));
    const second = (await heard()) as typeof first;
    expect(second).toMatchObject({
      code: "discard-to-confirm",
      text: expect.stringMatching(
        /^Isto se perde:\n- `c3d4e5f` `ajusta o parser`\nPode haver mais, que a Factory não conseguiu ver\.\nO Trabalho continua de `a1b2c3d`\.\nPara aceitar, repita com o código [0-9a-f]{6}\.$/,
      ),
    });
    expect(second.next).not.toBe(first.next);
    expect(losses()).toEqual([]);
    await give(second.next.slice(line.length + 1));
    expect((await heard())!.text).toBe(
      "a1 resolvido. Perda aceita: `c3d4e5f` `ajusta o parser`. Pode haver mais, que a Factory não conseguiu ver. O Trabalho continua de `a1b2c3d`. Estado: em execução.",
    );
  });

  test("nobody knows what there is", async () => {
    const { heard, accept, give } = await failed({ atRisk: [], dataMissing: true });
    await give("a1 discard");
    expect((await heard())!.text).toMatch(
      /^Isto se perde: não foi possível saber\.\nO Trabalho continua do começo\.\nPara aceitar/,
    );
    await accept("a1 discard");
    expect((await heard())!.text).toMatch(
      /^a1 resolvido\. Perda aceita: não foi possível saber\. O/,
    );
  });

  test("a later episode says the same: the code of the one before is not enough", async () => {
    const unknown = { atRisk: [], dataMissing: true };
    const { heard, give, save, resolve, fail, losses } = await failed(unknown);
    await give("a1 discard");
    const { next } = (await heard()) as { readonly next: string };
    save();
    resolve("stop e1");
    await heard();
    fail(unknown);
    await heard();
    await give(next.slice(line.length + 1).replace("a1", "a2"));
    expect(await heard()).toMatchObject({ code: "discard-to-confirm" });
    expect(losses()).toEqual([]);
  });

  test("50 commits fit in the list, and no more", async () => {
    const { heard, accept, say, give } = await failed({ atRisk: commits(50) });
    await give("a1 discard");
    const all = shownOf(50).map((commit) => `- ${commit}`);
    expect((await heard())!.text.split("\n").slice(1, -2)).toEqual(all);
    say({ atRisk: commits(52) });
    await give("a1 discard");
    expect((await heard())!.text.split("\n").slice(1, -2)).toEqual([...all, "- e mais 2"]);
    await accept("a1 discard");
    expect((await heard())!.text).toContain(
      `Perda aceita: ${shownOf(10).join(", ")} e mais 42. O Trabalho`,
    );
  });

  test("the agent still works there, and another notice has nothing to lose", async () => {
    const { give, heard, say, stop } = await failed({ discardable: false });
    await give("a1 discard");
    expect(await heard()).toEqual(working);
    say({ discardable: true });
    stop(sampleStop("failed"));
    await heard();
    await give("a2 discard");
    expect(await heard()).toMatchObject({ code: "act-not-accepted", next: `${line} a2 resume` });
  });

  test("the run ended before it heard that it may go on: what was lost is lost", async () => {
    const { accept, heard, execution, work } = await failed();
    const final = {
      kind: "final",
      outcome: "ended",
      spent: { seconds: 60, costMicroUsd: 0, unknownMessages: 0 },
    } as const;
    execution.stopActs.continueFromSafePoint = async () => final;
    await accept("a1 discard");
    expect(await heard()).toMatchObject({
      kind: "accepted",
      text: "a1 resolvido. Perda aceita: `c3d4e5f` `ajusta o parser`. Estado: na fila.",
    });
    expect(work().runs[0]!.over).toMatchObject({ outcome: "ended" });
  });
});

describe("between the code and the loss, something happens: nothing is lost", () => {
  const cases: readonly (readonly [what: string, (place: Failed) => unknown, reply: object])[] = [
    [
      "there is another commit",
      ({ say }) => say({ atRisk: commits(1) }),
      { code: "discard-to-confirm", text: expect.stringContaining("- `0000000`\n") },
    ],
    ["the agent works again", ({ say }) => say({ discardable: false }), working],
    ["it was saved", ({ save }) => save(), nothing],
  ];
  const accepted = async () => {
    const place = await failed();
    await place.give("a1 discard");
    await place.heard();
    await place.give("a1 discard 64b23e");
    return place;
  };

  /** The process falls with the loss accepted, and Engineering did not hear it. */
  const fallen = async () => {
    const place = await accepted();
    const { engineering, work, advance } = place;
    const { preservationRisk } = engineering;
    const discarded = preservationRisk.discarded.bind(preservationRisk);
    preservationRisk.discarded = () => Promise.reject(new Error("the process fell"));
    await expect(advance()).rejects.toThrow("the process fell");
    expect(work().discards).toHaveLength(1);
    place.restart();
    preservationRisk.discarded = discarded;
    return place;
  };

  test.for(cases)("%s, after a fall", async ([, happens, reply]) => {
    const place = await fallen();
    const { heard, losses, work } = place;
    happens(place);
    expect(await heard()).toMatchObject(reply);
    expect([losses(), work().discards]).toEqual([[], []]);
  });

  test("nothing happens, after a fall: it is recorded and lost once", async () => {
    const { heard, losses, work } = await fallen();
    expect(await heard()).toMatchObject({ kind: "accepted" });
    expect([losses().length, work().discards.length]).toEqual([1, 1]);
  });

  test("the agent works again, or it was saved, right after Engineering said what there is", async () => {
    for (const [, happens, reply] of cases.slice(1)) {
      const place = await accepted();
      const { engineering, heard, losses, work, advance } = place;
      const { preservationRisk } = engineering;
      const read = preservationRisk.read.bind(preservationRisk);
      preservationRisk.read = async (request) => {
        const answer = await read(request);
        happens(place);
        return answer;
      };
      // It throws while the agent works there, and is asked again.
      await advance().catch(() => {});
      preservationRisk.read = read;
      expect(await heard()).toMatchObject(reply);
      expect([losses(), work().discards]).toEqual([[], []]);
    }
  });

  test("from what was read to the loss, nothing else goes on in the process", async () => {
    const { engineering, heard, advance } = await accepted();
    const { preservationRisk } = engineering;
    const read = preservationRisk.read.bind(preservationRisk);
    const discarded = preservationRisk.discarded.bind(preservationRisk);
    let hasPassed = false;
    preservationRisk.read = async (request) => {
      setImmediate(() => void (hasPassed = true));
      return read(request);
    };
    preservationRisk.discarded = async (request) => {
      expect(hasPassed).toBe(false);
      return discarded(request);
    };
    await advance();
    expect(await heard()).toMatchObject({ kind: "accepted" });
  });

  test("another person was faster: one loss, and only one of them did it", async () => {
    const { give, heard, losses, kept, work } = await accepted();
    await give("a1 discard 64b23e");
    expect(await heard()).toEqual(nothing);
    expect(kept.replies.get("1-c2")).toMatchObject({ kind: "accepted" });
    expect(losses()).toHaveLength(1);
    expect(work().discards).toHaveLength(1);
  });

  test("the team cancels: what it accepted to lose is lost when the Work is over, and nothing keeps the slot", async () => {
    const place = await accepted();
    const { cancel, heard, kept, losses, work } = place;
    await cancel();
    await heard(4);
    expect(kept.replies.get("1-c2")).toEqual({
      kind: "accepted",
      text: "Perda aceita: `c3d4e5f` `ajusta o parser`. O Trabalho w1 não guarda mais nada.",
    });
    expect([work().outcome!.kind, losses().length]).toEqual(["canceled", 1]);
    expect(place.resources.slots.held.size).toBe(0);
  });

  test("the team cancels after the loss, or before it saw what would be lost", async () => {
    const place = await accepted();
    const { advance, cancel, give, heard, kept } = place;
    await give("a1 discard");
    await advance();
    await cancel();
    await heard();
    const over = "O Trabalho w1 já terminou, cancelado.";
    expect(kept.replies.get("1-c2")).toMatchObject({
      code: "work-ended",
      text: `${over} Perda aceita: \`c3d4e5f\` \`ajusta o parser\`.`,
    });
    expect(kept.replies.get("1-c3")).toMatchObject({ code: "work-ended", text: over });
  });
});

describe("what a Work that is over still has", () => {
  test("without the code, and with it: the slot is free", async () => {
    const place = await retained();
    const { give, heard, losses, work } = place;
    const { slots } = place.resources;
    expect(slots.held.size).toBe(1);
    await give("w1 discard");
    expect(await heard()).toEqual({
      kind: "refused",
      code: "discard-to-confirm",
      text: "Isto se perde:\n- `c3d4e5f` `ajusta o parser`\nPara aceitar, repita com o código 64b23e.",
      next: `${line} w1 discard 64b23e`,
    });
    expect([losses().length, slots.held.size]).toEqual([0, 1]);
    await give("w1 discard 64b23e");
    expect(await heard()).toEqual({
      kind: "accepted",
      text: "Perda aceita: `c3d4e5f` `ajusta o parser`. O Trabalho w1 não guarda mais nada.",
    });
    expect([losses().length, slots.held.size]).toEqual([1, 0]);
    expect(work().discards).toMatchObject([{ act: "1-c3", by: "ana" }]);
    await give("w1 discard 64b23e");
    expect(await heard()).toEqual(nothing);
  });

  test("the record of Engineering is damaged: nothing is decided until it can be read", async () => {
    const { engineering, works, give, heard, process, asked } = await retained();
    const { kept } = engineering.changeSituation;
    const { unit } = works()[0]!;
    const change = kept.get(unit)!;
    kept.set(unit, "unreadable");
    await give("w1 discard");
    expect(await heard()).toBeUndefined();
    expect(await process().give(asked.at(-1)!)).toEqual({
      kind: "pending",
      text: "`w1 discard`: a Factory ainda não terminou de cumprir o comando. O resultado aparece na consulta deste Ticket.",
    });
    kept.set(unit, change);
    expect(await heard()).toMatchObject({ code: "discard-to-confirm" });
  });

  test("it ended before Engineering knew of it, or with nothing left there", async () => {
    const place = await linked();
    const { give, go, kept, resources } = place;
    resources.slots.limit = 0;
    place.label();
    await go(1);
    await place.cancel();
    await go(1);
    await give("w1 discard");
    await go(1);
    expect(kept.replies.get("1-c2")).toEqual(nothing);
  });

  test("a Work that goes on, or that is ending, and one that there never was", async () => {
    const { give, cancel, execution } = await failed();
    expect(await give("w1 discard")).toEqual({
      kind: "refused",
      code: "discard-not-possible",
      text: `O Trabalho w1 ainda não terminou. Para aceitar a perda: \`${line} a1 discard\`.`,
      next: `${line} a1 discard`,
    });
    expect(await give("w2 discard")).toEqual({
      kind: "refused",
      code: "unknown-ref",
      text: "w2 não existe neste Ticket. O último Trabalho é w1.",
      next: null,
    });
    execution.runControl.setLevel = async () => ({ kind: "withheld" });
    await cancel();
    expect(await give("w1 discard")).toEqual({
      kind: "refused",
      code: "discard-not-possible",
      text: "O Trabalho w1 ainda não terminou. Nada foi descartado. Repita o comando quando ele terminar.",
      next: null,
    });
  });

  test("before the first Work is born, and when its record is damaged", async () => {
    const place = await linked();
    const { give, kept, look, process, go } = place;
    place.label();
    await look();
    expect(await give("w1 discard")).toMatchObject({ code: "no-work" });
    await process().enter();
    expect(await give("w1 discard")).toMatchObject({ code: "discard-not-possible" });
    await go(1);
    kept.damaged.add(`work/${place.works()[0]!.unit}`);
    expect(await give("w1 discard")).toEqual({ kind: "unreadable" });
  });

  test("the one before is damaged, and the one of now can be read", async () => {
    const place = await retained();
    const { accept, give, go, heard, kept, label, works } = place;
    await accept("w1 discard");
    await heard();
    label();
    await go(2);
    expect(works()).toHaveLength(2);
    kept.damaged.add(`work/${works()[0]!.unit}`);
    expect(await give("w1 discard")).toEqual({ kind: "unreadable" });
    expect(await give("interrupt")).toMatchObject({ kind: "accepted" });
  });
});

describe("somebody merges the pull request while something is at risk", () => {
  /** The run published, and what its agent did after that cannot be saved. */
  const merged = async (isSaved = false, isNamed = true, isHeard = true) => {
    const place = await linked();
    place.label();
    await place.go(2);
    place.publish(false);
    place.fail();
    await place.go(1);
    const cause = { code: "preservation-failed", text: "um defeito" };
    const unnamed = { allocation: "act1", episode: null, cause };
    if (!isNamed) place.endRun(place.openRun()!, "ended", unnamed);
    const notNow = async () => ({ kind: "withheld" });
    if (!isHeard) Object.assign(place.engineering.workUnits, { end: notNow });
    const send = place.tracker.send.bind(place.tracker);
    if (isSaved) place.tracker.send = async () => ({ kind: "withheld" });
    place.merge();
    await place.go(3);
    if (isSaved) place.save();
    place.tracker.send = send;
    await place.go(3);
    const said = place.issue.comments.filter(({ body }) => body.includes("ficou por guardar"));
    return { ...place, said };
  };

  test("the team reads what was left, and how to solve it, and the slot is free only after that", async () => {
    const { said, works, resources, give, go, kept } = await merged();
    expect(works()[0]!.work.outcome).toMatchObject({ kind: "delivered" });
    expect(said).toHaveLength(1);
    expect(said[0]!.body).toContain("Em risco: `c3d4e5f` `ajusta o parser`.");
    expect(resources.slots.held.size).toBe(1);
    await give("w1 discard 64b23e");
    await go(1);
    expect(kept.replies.get("1-c1")).toMatchObject({ kind: "accepted" });
    expect(resources.slots.held.size).toBe(0);
  });

  test("it was saved before the comment could go out: nobody reads it", async () => {
    // Also when the run ended without the name of the episode.
    for (const isNamed of [true, false]) {
      const { said, issue } = await merged(true, isNamed);
      expect([said, issue.isOpen]).toEqual([[], false]);
    }
  });

  test("Engineering did not hear the end yet, and may still have to say what was left", async () => {
    const { said } = await merged(true, false, false);
    expect(said).toHaveLength(1);
  });
});

test("without a Controller, it is recorded, and waits for the next start", async () => {
  const { create, heard, kept } = await failed();
  const command = { id: "1-cli", author: "ana" };
  const request = { command, ticket: "acme/a#41", text: "a1 discard" };
  expect(await create({ mode: "cli" }).give(request)).toMatchObject({
    kind: "pending",
    text: expect.stringContaining("o Controlador ser iniciado"),
  });
  await heard();
  expect(kept.replies.get("1-cli")).toMatchObject({ code: "discard-to-confirm" });
});

test("the Controller stops while Engineering answers: nothing is decided", async () => {
  const act = async (place: Failed, text: string, name: string, of: object) => {
    const { give, process, advance, asked, kept, restart, heard } = place;
    await give(text);
    const real = (of as Record<string, unknown>)[name];
    const stop = () => {
      process().stopping.abort();
      return new Promise<never>(() => {});
    };
    Object.assign(of, { [name]: stop });
    await advance();
    expect(kept.replies.has(`1-c${asked.length}`)).toBe(false);
    Object.assign(of, { [name]: real });
    restart();
    return await heard();
  };
  const place = await failed();
  const { preservationRisk } = place.engineering;
  const shown = { code: "discard-to-confirm" };
  expect(await act(place, "a1 discard", "read", preservationRisk)).toMatchObject(shown);
  const last = await act(place, "a1 discard 64b23e", "discarded", preservationRisk);
  expect(last).toMatchObject({ kind: "accepted" });
  const other = await retained();
  for (const of of [other.engineering.changeSituation, other.engineering.preservationRisk])
    expect(await act(other, "w1 discard", "read", of)).toMatchObject(shown);
});

test("Engineering does not know the episode: it is a defect, and the command waits", async () => {
  const { give, advance, engineering, kept } = await failed();
  await give("a1 discard 64b23e");
  const { preservationRisk } = engineering;
  preservationRisk.discarded = async () => ({ kind: "unknown-episode" });
  await expect(advance()).rejects.toThrow("Engineering does not know the discard 1-c1");
  expect(kept.replies.size).toBe(0);
});
