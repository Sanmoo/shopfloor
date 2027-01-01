import { expect, test } from "vitest";
import { type Comment, toCheck } from "../../src/domain/comment.ts";
import { newMerge } from "../../src/domain/merge.ts";
import { newPublication, publicationId } from "../../src/domain/publication.ts";
import { addComment, addPullRequest, factory, type Fate } from "../doubles/github.ts";
import { installation, minute, w1 } from "./installation.ts";

const marker = `<!-- factory:status:k3v9x2m7q1ab ${w1} -->`;
const url = "https://github.com/acme/app/pull/1";

/** At 10:00, W1 has an open pull request, and nobody wrote in it yet. */
function opened() {
  const place = installation();
  const { github, changes, pullRequests, comments, publications, clock, create, writes } = place;
  const app = github.repositories[0]!;
  const change = { ...changes.get(w1)!, identity: { number: 777, node: "R_777" } };
  changes.set(w1, change);
  const one = addPullRequest(app, { head: change.branch });
  const linked = {
    number: 1,
    node: one.node,
    url,
    state: "open",
    readAt: null,
    merge: null,
  } as const;
  pullRequests.set(w1, { tip: null, linked });
  let reads = 0;
  github.whileReading = () => void (reads += 1);
  /** What the loop does until nothing is left to do, for a day at most. Answers how long it took, in seconds. */
  async function finish(process = create()): Promise<number> {
    const from = clock.elapsed();
    for (let looks = 0; looks < 100; looks += 1) {
      const [answer] = (await process.comment()) as (
        | { waitSeconds: number }
        | string
        | undefined
      )[];
      const isLeft = process.objects().some((object) => {
        const { due, next } = process.plan(object);
        return due.length > 0 || next;
      });
      if (!isLeft) return (clock.elapsed() - from) / 1000;
      if (typeof answer === "string")
        await clock.advance(clock.now().until(answer).total("milliseconds"));
      else if (answer) await clock.advance(answer.waitSeconds * 1000);
    }
    throw new Error("it never ends");
  }
  const inform = async (version: number, text = `Bloco ${version}`) =>
    (await create().acts.informWorkBlock({ unit: w1, version, text })).kind;
  const change_ = (other: Partial<Comment>) => comments.set(w1, { ...comments.get(w1)!, ...other });
  return {
    ...place,
    app,
    one,
    finish,
    inform,
    sent: github.commented!,
    /** How many times GitHub was asked, since the last time that somebody asked this. */
    reads: () => {
      const before = reads;
      reads = 0;
      return before;
    },
    change: change_,
    /** As a request of the team. */
    check: () => void comments.set(w1, toCheck(comments.get(w1)!)),
    /** The process asks to publish, with this for the team. */
    publish: (run: string, text: string) => {
      const show = [{ kind: "text", title: "Plano", text }] as const;
      const asked = { attempt: 1, request: 1, version: null, title: null, body: null, show };
      const made = newPublication({ unit: w1, run, position: "1" }, asked, clock.now().toString());
      publications.set(publicationId(made), made);
    },
    /** The loop of the merges found this. */
    merge: (outcome: "integrated" | null) => {
      const landing = { commit: "4e5f6a7b8c", branch: "main", repository: "acme/app" };
      const merge = { ...newMerge("2026-12-26T11:00:00.000Z"), landing, outcome };
      pullRequests.set(w1, { tip: null, linked: { ...linked, state: "merged", merge } });
    },
    end: () => {
      create().keepEnd(w1);
      changes.set(w1, { ...change, endedAt: clock.now().toString() });
    },
    stateOf: async () => {
      const readiness = await create().readinessSituation.read({ unit: w1 });
      const { effects } = (await create().changeSituation.read({ unit: w1 })) as {
        effects: readonly { nextAt: string | null }[];
      };
      if (readiness.kind !== "known") throw new Error(readiness.kind);
      const { state, cause } = readiness.comment;
      return [
        state,
        ...(cause ? [cause.code] : []),
        ...effects.map(({ nextAt }) => nextAt !== null),
      ];
    },
    recover: () => (writes.last = Number.POSITIVE_INFINITY),
  };
}
type Place = ReturnType<typeof opened>;
const bodies = ({ one }: Place) => one.comments.map(({ body }) => body);

test("the first one is written at once, also without a block, and then there is nothing to do", async () => {
  const place = opened();
  expect(await place.stateOf()).toEqual(["waiting"]);
  await place.finish();
  expect(bodies(place)).toEqual([expect.stringContaining(`${marker}\n**Prontidão:**`)]);
  expect(await place.stateOf()).toEqual(["current"]);
  place.reads();
  for (let times = 0; times < 5; times += 1) {
    await place.clock.advance(minute);
    await place.create().comment();
  }
  expect([place.sent.length, place.reads()]).toEqual([1, 0]);
});

test("a block that comes before the pull request waits for it", async () => {
  const place = opened();
  const own = place.pullRequests.get(w1)!;
  place.pullRequests.delete(w1);
  expect(await place.inform(1, "Trabalhando")).toBe("recorded");
  expect(place.woken).toEqual([`comment/${w1}`]);
  await place.finish();
  expect(await place.stateOf()).toEqual(["none"]);
  place.pullRequests.set(w1, own);
  await place.finish();
  expect(bodies(place)).toEqual([expect.stringContaining("\n\nTrabalhando")]);
});

type Reading = {
  readonly set: (place: Place) => unknown;
  /** What each comment that is there has. */
  readonly after: readonly string[];
  readonly state: readonly unknown[];
};
const edited = "Uma pessoa editou este comentário";
const known: Record<string, Reading> = {
  "as the Factory left it": { set: () => {}, after: ["Bloco 2"], state: ["current"] },
  "edited by a person": {
    set: ({ one }) => (one.comments[0]!.body = "nada disso"),
    after: [edited],
    state: ["current"],
  },
  "with another end of line, and nothing else": {
    set: ({ one }) =>
      (one.comments[0]!.body = `${one.comments[0]!.body.replaceAll("\n", "\r\n")}\r\n`),
    after: ["Bloco 2"],
    state: ["current"],
  },
  "deleted, and there is no other": {
    set: ({ one }) => one.comments.pop(),
    after: [],
    state: ["blocked", "comment-removed", false],
  },
  "deleted, and there is another of the Factory": {
    set: ({ one }) => {
      one.comments.pop();
      addComment(one, `${marker}\nvelho`, factory);
    },
    after: ["Bloco 2"],
    state: ["current"],
  },
  "deleted, and there are two others": {
    set: ({ one }) => {
      one.comments.pop();
      for (const text of ["um", "dois"]) addComment(one, `${marker}\n${text}`, factory);
    },
    after: ["um", "dois"],
    state: ["blocked", "comment-duplicated", false],
  },
};
test.for(Object.entries(known))(
  "before another text, the one that is there was %s",
  async ([, { set, after, state }]) => {
    const place = opened();
    await place.inform(1);
    await place.finish();
    await place.clock.advance(minute);
    set(place);
    await place.inform(2);
    await place.finish();
    expect(bodies(place)).toEqual(after.map((text) => expect.stringContaining(text)));
    expect(bodies(place).join().includes(edited)).toBe(after[0] === edited);
    expect(await place.stateOf()).toEqual(state);
  },
);

const stopped = Object.entries(known).filter(([, { state }]) => state[0] === "blocked");
test.for(stopped)("%s: GitHub is asked for nothing else, whatever comes", async ([, { set }]) => {
  const place = opened();
  await place.finish();
  await place.clock.advance(minute);
  set(place);
  await place.inform(1);
  await place.finish();
  place.reads();
  place.sent.splice(0);
  await place.inform(2);
  for (let times = 0; times < 5; times += 1) {
    await place.clock.advance(60 * minute);
    await place.create().comment();
  }
  expect([place.reads(), place.sent]).toEqual([0, []]);
});

const person = { __typename: "User", login: "ana" };
const otherApp = { __typename: "Bot", login: "outro" };
test("nobody else's comment is ever changed, also with the marker of the Factory", async () => {
  const place = opened();
  const texts = [
    [`${marker}\n<!-- imitação -->`, person],
    [`${marker}\noutro App`, otherApp],
    ["de quem apagou a conta", null],
  ] as const;
  for (const [body, author] of texts) addComment(place.one, body, author);
  await place.finish();
  await place.clock.advance(minute);
  await place.inform(1);
  await place.finish();
  expect(bodies(place).slice(0, 3)).toEqual(texts.map(([body]) => body));
  expect(place.one.comments.map(({ author }) => author)).toEqual([person, otherApp, null, factory]);
});

test("the answer of the first one is lost, and a person takes the marker away before the Factory sees it: no other is created", async () => {
  const place = opened();
  place.github.fates.push("lost");
  await place.create().comment();
  expect(await place.stateOf()).toEqual(["waiting", true]);
  place.one.comments[0]!.body = "apaguei a primeira linha";
  await place.finish();
  await place.inform(1);
  await place.finish();
  expect(bodies(place)).toEqual([expect.stringContaining(edited)]);
});

type Ending = {
  readonly fate: Fate;
  readonly sent: number;
  readonly seconds: number;
  readonly state: readonly unknown[];
};
const endings: Record<string, Ending> = {
  "it is confirmed": { fate: "answered", sent: 1, seconds: 0, state: ["current"] },
  "the answer is lost, and the next look finds it": {
    fate: "lost",
    sent: 1,
    seconds: 10,
    state: ["current"],
  },
  "it never arrived, and three looks prove it": {
    fate: "vanished",
    sent: 2,
    seconds: 60,
    state: ["current"],
  },
  "GitHub limits the calls: nobody takes a step": {
    fate: "limited",
    sent: 1,
    seconds: 60,
    state: ["current"],
  },
  "GitHub limits the calls right after the last question": {
    fate: "closed",
    sent: 2,
    seconds: 60,
    state: ["current"],
  },
  "it did not leave this machine": { fate: "not-sent", sent: 2, seconds: 10, state: ["current"] },
  "GitHub refuses it": {
    fate: "refused",
    sent: 1,
    seconds: 0,
    state: ["blocked", "comment-refused", false],
  },
};
test.for(
  Object.entries(endings).flatMap(([name, ending]) =>
    (["the first one", "another text"] as const).map((which) => [name, which, ending] as const),
  ),
)("%s, of %s", async ([, which, { fate, sent, seconds, state }]) => {
  const place = opened();
  if (which === "another text") {
    await place.finish();
    await place.clock.advance(minute);
    await place.inform(1);
    place.sent.splice(0);
  }
  place.github.fates.push(fate);
  expect(await place.finish()).toBe(seconds);
  expect(place.sent.length).toBe(sent);
  expect(await place.stateOf()).toEqual(state);
  const isThere = which === "another text" || state[0] === "current";
  expect(place.one.comments.length).toBe(isThere ? 1 : 0);
});

test("GitHub takes long to show the one that was created: two looks without it prove nothing", async () => {
  const place = opened();
  place.github.fates.push("lost");
  place.github.areCommentsLate = true;
  for (const step of [0, 10_000, 20_000]) {
    await place.clock.advance(step);
    await place.create().comment();
  }
  place.github.areCommentsLate = false;
  await place.finish();
  expect([place.one.comments.length, place.sent.length]).toEqual([1, 1]);
});

test("a look that GitHub does not answer between two others does not count, and the three have to be in a row", async () => {
  const place = opened();
  const { github, clock, create, comments } = place;
  github.fates.push("vanished");
  for (const isDown of [false, false, true, false]) {
    github.isDown = isDown && place.sent.length > 0;
    await create().comment();
    await clock.advance(30 * minute);
  }
  expect([place.sent.length, comments.get(w1)!.sending!.absences]).toEqual([1, 1]);
});

test("nobody can read it for all the looks: it stops, and only the team makes it go on", async () => {
  const place = opened();
  const { github } = place;
  github.isDown = true;
  const day = 24 * 60 * 60;
  expect(await place.finish()).toBeLessThan(day);
  expect(place.reads()).toBe(31);
  expect(await place.stateOf()).toEqual(["blocked", "comment-no-answer", false]);
  github.isDown = false;
  await place.finish();
  expect(place.sent).toEqual([]);
  place.check();
  await place.finish();
  expect(await place.stateOf()).toEqual(["current"]);
  expect(place.sent.length).toBe(1);
});

test("the machine slept for a night: the looks that nobody made do not count", async () => {
  const place = opened();
  place.github.fates.push("vanished");
  await place.create().comment();
  await place.clock.advance(600 * minute);
  expect(await place.stateOf()).toEqual(["waiting", true]);
  await place.create().comment();
  expect(await place.stateOf()).toEqual(["waiting", true]);
  await place.finish();
  expect(await place.stateOf()).toEqual(["current"]);
});

test("a pull request that takes no comments: one request, and then nothing, until the team asks", async () => {
  const place = opened();
  place.one.isLocked = true;
  await place.finish();
  place.reads();
  for (let times = 1; times < 30; times += 1) {
    await place.inform(times);
    await place.clock.advance(minute);
    await place.create().comment();
  }
  expect([place.sent.length, place.reads()]).toEqual([1, 0]);
  place.check();
  await place.finish();
  expect([place.sent.length, place.reads()]).toEqual([2, 1]);
  expect(await place.stateOf()).toEqual(["blocked", "comment-refused", false]);
  place.one.isLocked = false;
  place.check();
  await place.finish();
  expect(bodies(place)).toEqual([expect.stringContaining("Bloco 29")]);
});

test("one that somebody deleted comes back when the team asks, without what was said of the other", async () => {
  const place = opened();
  await place.finish();
  place.one.comments[0]!.body = "nada disso";
  await place.inform(1);
  await place.finish();
  expect(bodies(place)[0]).toContain(edited);
  place.one.comments.pop();
  await place.inform(2);
  await place.finish();
  expect(place.one.comments).toEqual([]);
  place.check();
  await place.finish();
  expect(bodies(place)).toEqual([expect.stringContaining("Bloco 2")]);
  expect(bodies(place)[0]).not.toContain(edited);
});

test("the team asks, and the comment is there; a person deletes it while the writing still fails: it does not come back", async () => {
  const place = opened();
  await place.finish();
  await place.inform(1);
  place.check();
  place.github.fates.push("not-sent");
  await place.create().comment();
  place.one.comments.pop();
  await place.finish();
  expect(place.one.comments).toEqual([]);
  expect(await place.stateOf()).toEqual(["blocked", "comment-removed", false]);
});

test("there were two, and a person deletes one: when the team asks, the other one goes on", async () => {
  const place = opened();
  for (const text of ["um", "dois"]) addComment(place.one, `${marker}\n${text}`, factory);
  await place.finish();
  expect(await place.stateOf()).toEqual(["blocked", "comment-duplicated", false]);
  place.one.comments.pop();
  place.check();
  await place.finish();
  expect(bodies(place)).toEqual([expect.stringContaining("**Prontidão:**")]);
  expect(bodies(place)[0]).not.toContain(edited);
});

test("the team asks to check one with nothing new: it is read, and created again if it is gone", async () => {
  const place = opened();
  await place.finish();
  place.check();
  await place.finish();
  expect([place.sent.length, place.reads()]).toEqual([1, 2]);
  place.one.comments.pop();
  place.check();
  await place.finish();
  expect([place.sent.length, place.one.comments.length]).toEqual([2, 1]);
});

test("ten blocks in a minute: after the first one, one writing for each cadence, with the last text", async () => {
  const place = opened();
  for (let version = 1; version <= 10; version += 1) {
    expect(await place.inform(version)).toBe("recorded");
    await place.create().comment();
    await place.clock.advance(6_000);
  }
  await place.finish();
  const blockOf = (body: string) => /Bloco \d+/.exec(body)![0];
  expect(place.sent.map(blockOf)).toEqual(["Bloco 1", "Bloco 10"]);
});

test("without a cadence, only the first one is written", async () => {
  const place = opened();
  place.pollingCadence.values = null as never;
  await place.create().comment();
  await place.inform(1);
  expect(await place.create().comment()).toEqual([{ waitSeconds: 60 }]);
  expect(place.sent.length).toBe(1);
});

test("the clock goes back a day: another text does not wait for it", async () => {
  const place = opened();
  await place.finish();
  const [at] = ["2026-12-27T10:00:00.000Z"];
  place.change({ confirmed: { ...place.comments.get(w1)!.confirmed!, at: at! } });
  await place.inform(1);
  expect(await place.finish()).toBe(0);
  place.github.fates.push("vanished");
  place.check();
  await place.inform(2);
  await place.create().comment();
  place.change({ steppedAt: at! });
  expect(await place.finish()).toBeLessThan(120);
});

test("the Installation begins to stop while the writing is prepared: nothing leaves, and it goes on after that", async () => {
  const place = opened();
  const { github, operatingCondition } = place;
  github.meanwhile = () => void (operatingCondition.isStopping = true);
  expect(await place.create().comment()).toEqual([{ waitSeconds: 60 }]);
  expect(await place.create().comment()).toEqual([{ waitSeconds: 60 }]);
  expect([place.sent, place.reads()]).toEqual([[], 1]);
  operatingCondition.isStopping = false;
  github.meanwhile = undefined;
  await place.finish();
  expect(place.sent.length).toBe(1);
});

test("another block comes while the writing is prepared: only the new one leaves", async () => {
  const place = opened();
  await place.inform(1);
  place.github.meanwhile = async () => {
    place.github.meanwhile = undefined;
    await place.inform(2);
  };
  await place.finish();
  expect(place.sent).toEqual([expect.stringContaining("Bloco 2")]);
});

test("another block comes while the comment is read, or while it leaves: it is not lost", async () => {
  const place = opened();
  await place.inform(1);
  place.github.whileReading = async () => {
    place.github.whileReading = undefined;
    await place.inform(2);
  };
  await place.finish();
  place.github.fates.push("lost");
  await place.inform(3);
  await place.clock.advance(minute);
  await place.create().comment();
  await place.inform(4);
  await place.finish();
  expect(place.sent.map((body) => /Bloco \d/.exec(body)![0])).toEqual([
    "Bloco 2",
    "Bloco 3",
    "Bloco 4",
  ]);
});

test("the text goes back to what it was while nobody knows what became of the last writing: that one is undone", async () => {
  const place = opened();
  await place.inform(1, "antes");
  await place.finish();
  await place.clock.advance(minute);
  await place.inform(2, "durante");
  place.github.fates.push("lost");
  await place.create().comment();
  await place.inform(3, "antes");
  await place.finish();
  expect(bodies(place)).toEqual([expect.stringContaining("antes")]);
});

test("GitHub keeps the text in another way: it is not written again, and nobody is said to have changed it", async () => {
  const place = opened();
  place.github.keeps = (body) => body.replaceAll("—", "-").replace("Prontidão", "Prontidao");
  await place.finish();
  await place.clock.advance(minute);
  await place.finish();
  await place.inform(1);
  await place.finish();
  expect(place.sent.length).toBe(2);
  expect(place.sent[1]).not.toContain(edited);
});

test("the work loop tells one writing from the next", async () => {
  const place = opened();
  const markOf = () => place.create().plan(`comment/${w1}`).due[0]!.mark;
  const first = markOf();
  await place.finish();
  await place.inform(1);
  const second = markOf();
  place.github.fates.push("vanished");
  await place.clock.advance(minute);
  await place.create().comment();
  await place.clock.advance(minute);
  expect(new Set([first, second, markOf()]).size).toBe(3);
});

test("the Controller stops while the comment is read: nothing is recorded", async () => {
  const place = opened();
  const process = place.create();
  place.github.whileReading = process.stop;
  await process.comment();
  expect(place.comments.size).toBe(0);
});

test("GitHub limits the readings: nobody takes a step", async () => {
  const place = opened();
  place.github.isLimited = true;
  for (let times = 0; times < 100; times += 1) {
    expect(await place.create().comment()).toEqual([{ waitSeconds: 60 }]);
    await place.clock.advance(minute);
  }
  place.github.isLimited = false;
  expect(await place.finish()).toBe(0);
});

test("what the process chose to show is of its last request, and a later one takes its place", async () => {
  const place = opened();
  place.publish("r1", "o primeiro");
  await place.finish();
  expect(bodies(place)[0]).toContain("> o primeiro");
  place.publish("r2", "o segundo");
  await place.finish();
  expect(bodies(place)[0]).toContain("> o segundo");
  expect(bodies(place)[0]).not.toContain("o primeiro");
});

test("after the end, what was to be said is said, and only the outcome of the merge and one more block come after it", async () => {
  const place = opened();
  await place.inform(1);
  await place.finish();
  await place.inform(2);
  place.end();
  place.publish("r1", "tarde demais");
  expect(await place.inform(3)).toBe("unit-ended");
  await place.finish();
  expect(place.sent.length).toBe(2);
  expect(place.sent[1]).toContain("Bloco 2");
  expect(place.sent[1]).not.toContain("tarde demais");

  // Nobody knows where yet: it is not one of the two.
  place.merge(null);
  await place.finish();
  expect(await place.inform(3)).toBe("unit-ended");
  expect(await place.stateOf()).toEqual(["current", true]);
  expect(place.sent.length).toBe(2);
  place.merge("integrated");
  await place.clock.advance(minute);
  await place.finish();
  expect(place.sent.length).toBe(3);
  expect(place.sent[2]).toContain("**Integrado** em `main`, no commit `4e5f6a7`.");
  expect(await place.inform(3)).toBe("recorded");
  expect(await place.inform(4)).toBe("unit-ended");
  await place.finish();
  expect(place.sent.length).toBe(4);
  expect(place.sent[3]).toContain("Bloco 3");
  await place.clock.advance(60 * minute);
  expect(place.create().objects()).toEqual([]);
});

test("a unit that ends with the outcome known takes no other block, and one that ends twice keeps what the first end had", async () => {
  const place = opened();
  place.merge("integrated");
  await place.inform(1);
  place.end();
  expect(await place.inform(2)).toBe("unit-ended");
  place.publish("r1", "tarde demais");
  place.create().keepEnd(w1);
  await place.finish();
  expect(bodies(place)).toEqual([expect.not.stringContaining("tarde demais")]);
});

test("the pull request of a unit that already ended is found only now: it says what there was to say", async () => {
  const place = opened();
  const own = place.pullRequests.get(w1)!;
  place.pullRequests.delete(w1);
  await place.inform(1, "Cancelado");
  place.end();
  await place.finish();
  place.pullRequests.set(w1, own);
  await place.finish();
  expect(bodies(place)).toEqual([expect.stringContaining("Cancelado")]);
});

test("one that stopped, of a unit that ended, is not looked at any more; and one without a record of its end is left as it is", async () => {
  const place = opened();
  place.github.fates.push("refused");
  await place.finish();
  place.end();
  await place.finish();
  expect(place.create().objects()).toEqual([]);
  place.merge("integrated");
  expect(place.create().objects()).toEqual([`comment/${w1}`]);
  await place.finish();
  expect(place.create().objects()).toEqual([]);
  place.comments.delete(w1);
  expect(place.create().objects()).toEqual([]);
  expect(await place.stateOf()).toEqual(["none"]);
});

test("the unit ends while the writing is prepared, and nobody could keep what there was to say: nothing leaves", async () => {
  const place = opened();
  place.github.meanwhile = () =>
    void place.changes.set(w1, { ...place.changes.get(w1)!, endedAt: "2026-12-26T10:00:00.000Z" });
  await place.finish();
  expect(place.sent).toEqual([]);
});

test("the record of the comment is damaged: nothing is written, and the unit ends all the same", async () => {
  const place = opened();
  place.comments.set(w1, "damaged" as never);
  await place.finish();
  place.end();
  expect([place.sent, place.comments.get(w1)]).toEqual([[], "damaged"]);
});

test("nobody informs the block of a unit that does not exist", async () => {
  const acts = opened().create().acts;
  await expect(acts.informWorkBlock({ unit: "nobody", version: 1, text: "" })).rejects.toThrow(
    "the unit nobody does not exist",
  );
});

test.for(["answered", "lost", "vanished"] as const)(
  "a fall after each write, with what left %s: one comment, with the last text",
  async (fate) => {
    /** Answers whether it fell. */
    async function live(last: number): Promise<boolean> {
      const place = opened();
      let falls = 0;
      const survive = async (work: () => Promise<unknown>) => {
        try {
          await work();
        } catch (error) {
          if (!String(error).includes("the process fell")) throw error;
          falls += 1;
          place.recover();
          await work();
        }
      };
      place.writes.last = last;
      for (const version of [1, 2]) {
        place.github.fates.push(fate);
        await survive(async () => await place.inform(version));
        await survive(async () => await place.finish());
        await place.clock.advance(minute);
      }
      expect(bodies(place)).toEqual([expect.stringContaining("Bloco 2")]);
      expect(await place.stateOf()).toEqual(["current"]);
      return falls > 0;
    }
    let writes = 0;
    while (await live(writes)) writes += 1;
    expect(writes).toBeGreaterThan(8);
  },
);
