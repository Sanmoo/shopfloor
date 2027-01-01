import { describe, expect, test } from "vitest";
import {
  type Asked,
  attempted,
  confirmedTip,
  type End,
  looked,
  newPublication,
  nextLook,
  type Publication,
  requested,
  toCheck,
} from "../../src/domain/publication.ts";

const start = Temporal.Instant.from("2026-12-26T10:00:00Z");
const after = (seconds: number) => start.add({ seconds });
const asked: Asked = {
  attempt: 1,
  request: 1,
  version: "c1",
  title: "Aceitar cartão",
  body: "Texto",
  show: [],
};
const place = { unit: "w1", run: "r1", position: "2" };
const first = newPublication(place, asked, start.toString());
const fact = { code: "code", text: "text" };
const waits = { kind: "waits", fact } as const;
const kindOf = ({ answers }: Publication) => answers.at(-1)!.answer.kind;

/** Looks at each instant, and says when that was, in seconds. The Controller is out until `from`. */
function looks(from = 0): number[] {
  const at: number[] = [];
  let publication = first;
  let seconds = from;
  while (kindOf(publication) === "under-way") {
    const next = nextLook(publication, after(seconds));
    if ("at" in next) seconds = start.until(next.at).total("seconds");
    else {
      at.push(seconds);
      publication = looked(publication, next.place, waits, after(seconds).toString());
    }
  }
  expect(publication.answers).toEqual([
    { attempt: 1, answer: { kind: "held", number: 2, fact, details: null } },
  ]);
  return at;
}
const minutes = 60;
const hours = 3600;

test("a look when it is due, and then the 30 steps", () => {
  const at = looks();
  expect(at.slice(0, 7)).toEqual([0, 10, 30, 1 * minutes, 5 * minutes, 10 * minutes, 2400]);
  expect(at).toHaveLength(31);
  expect(at.at(-1)).toBe(12 * hours + 40 * minutes);
});

test("the steps that went by without the Controller count as one", () => {
  // The next ones are where they always were.
  expect(looks(400).slice(0, 3)).toEqual([400, 10 * minutes, 2400]);
  expect(looks(13 * hours)).toEqual([13 * hours]);
});

test("the clock goes back: it looks at once, and the steps that are left count from there", () => {
  const seen = looked(first, 0, waits, after(0).toString());
  const back = after(-3 * hours);
  expect(nextLook(seen, back)).toEqual({ place: 1 });
  const again = looked(seen, 1, waits, back.toString());
  expect(nextLook(again, back)).toEqual({ at: back.add({ seconds: 20 }) });
  expect(nextLook(again, back.add({ seconds: 20 }))).toEqual({ place: 2 });
});

const refused = { kind: "refused", fact, details: null } as const;
const ends = {
  "under-way": first,
  held: looked(first, 0, { kind: "held", fact, details: null }, after(0).toString()),
  refused: looked(first, 0, refused, after(0).toString()),
  "no-effect": looked(first, 0, { ...refused, kind: "no-effect" }, after(0).toString()),
  uncertain: looked(
    attempted(first, after(0).toString(), null),
    0,
    { kind: "uncertain" },
    after(0).toString(),
  ),
  unresolved: looked(
    attempted(first, after(0).toString(), null),
    30,
    { kind: "uncertain" },
    after(0).toString(),
  ),
} satisfies Record<string, Publication>;
type Kind = keyof typeof ends;

test.for<[Kind, next: "the next request" | "another attempt"]>([
  ["held", "the next request"],
  ["refused", "another attempt"],
  ["no-effect", "another attempt"],
])("after `%s`, %s begins another calendar, with a new number", ([kind, what]) => {
  const attempt = what === "another attempt" ? 2 : 1;
  const next = requested(ends[kind], { ...asked, attempt, request: 2 }, after(50).toString());
  expect(kindOf(ends[kind])).toBe(kind);
  expect(next.answers.at(-1)).toEqual({ attempt, answer: { kind: "under-way", number: 3 } });
  expect(next.branch).toEqual({ ...first.branch, dueAt: after(50).toString() });
  expect(next.answers.slice(0, -1)).toEqual(attempt === 2 ? ends[kind].answers : []);
});

test.for<[Kind, Partial<Asked>]>([
  // It may still arrive, or it already did.
  ["uncertain", { attempt: 2, request: 2 }],
  ["unresolved", { attempt: 2, request: 2 }],
  ["uncertain", { request: 2 }],
  ["unresolved", { request: 2 }],
  ["under-way", { attempt: 2, request: 2 }],
  ["under-way", { request: 2 }],
  // Each one has its own way on.
  ["held", { attempt: 2, request: 2 }],
  ["refused", { request: 2 }],
  ["no-effect", { request: 2 }],
  // Older than the last one, and nobody ever made it.
  ["refused", { attempt: 2 }],
  ["refused", { attempt: 0, request: 2 }],
  ["refused", { attempt: 0, request: 0 }],
])("after `%s`, nobody may ask for it with %o", ([kind, other]) => {
  expect(() => requested(ends[kind], { ...asked, ...other }, after(50).toString())).toThrow(
    "cannot ask for it after",
  );
});

test.for<Partial<Asked>>([{ version: "c2" }, { title: "Outro" }, { body: null }])(
  "what is published never changes: %o",
  (other) => {
    for (const again of [asked, { ...asked, request: 2 }])
      expect(() => requested(ends.held, { ...again, ...other }, after(50).toString())).toThrow(
        "with something else",
      );
  },
);

test("the number grows with every answer, in every attempt", () => {
  const numbers: number[] = [];
  let publication = first;
  for (const attempt of [1, 2, 3]) {
    if (attempt > 1)
      publication = requested(
        publication,
        { ...asked, attempt, request: attempt },
        start.toString(),
      );
    numbers.push(publication.answers.at(-1)!.answer.number);
    publication = looked(
      attempted(publication, start.toString(), null),
      0,
      { kind: "uncertain" },
      start.toString(),
    );
    numbers.push(publication.answers.at(-1)!.answer.number);
    publication = looked(publication, 1, { ...refused, kind: "no-effect" }, start.toString());
    numbers.push(publication.answers.at(-1)!.answer.number);
  }
  expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(publication.answers.map(({ answer }) => answer.number)).toEqual([3, 6, 9]);
});

test("nothing leaves while nobody knows whether it already did", () => {
  expect(() => attempted(ends.uncertain, after(5).toString(), null)).toThrow(
    "whether it already left",
  );
});

const left = { at: after(4).toString(), expected: "c0", lookedAt: null, absences: 0 };
test.for<[what: string, End, Publication["branch"]["sending"], Kind]>([
  ["nobody knows", { kind: "uncertain" }, left, "uncertain"],
  ["the Installation is stopping", { kind: "withheld" }, left, "uncertain"],
  [
    "nobody could read it",
    { kind: "unread" },
    { ...left, lookedAt: after(5).toString() },
    "uncertain",
  ],
  ["GitHub limits it, and nothing left", waits, null, "under-way"],
  ["GitHub refused it", refused, null, "refused"],
  ["it did not arrive", { ...refused, kind: "no-effect" }, null, "no-effect"],
  ["it is there", { kind: "confirmed" }, null, "under-way"],
])("after a sending, %s", ([, end, sending, kind]) => {
  const next = looked(attempted(first, after(4).toString(), "c0"), 0, end, after(5).toString());
  expect(next.branch.sending).toEqual(sending);
  expect(kindOf(next)).toBe(kind);
  // Without another answer, the number stays.
  expect(next.answers[0]!.answer.number).toBe(kind === "under-way" ? 1 : 2);
});

test("the branch is expected at the last commit that was confirmed", () => {
  const at = (version: string, seconds: number) =>
    looked(
      newPublication(place, { ...asked, version }, start.toString()),
      0,
      { kind: "confirmed" },
      after(seconds).toString(),
    );
  const change = { versions: ["c0", "c1", "c2", "c3"].map((tip) => ({ tip, promotedAt: "" })) };
  expect(confirmedTip([], change)).toBeNull();
  expect(confirmedTip([ends.uncertain, ends.refused], change)).toBeNull();
  // The clock went back before the last one.
  expect(confirmedTip([at("c1", 9), at("c2", 5), at("c0", 1), ends.held], change)).toBe("c2");
});

describe("a pull request that is not where it should be", () => {
  const sentAt = 100 * minutes;
  /** The branch is confirmed, and the pull request left. Every step up to `place` went by. */
  function left(place: number): Publication {
    const confirmed = looked(first, 0, { kind: "confirmed" }, start.toString());
    const seen = looked(confirmed, place, waits, after(sentAt).toString());
    return attempted(seen, after(sentAt).toString(), "c1");
  }
  type Reading = [minutesAfterSending: number, place: number | null];
  const read = (publication: Publication, readings: readonly Reading[]) =>
    readings.reduce((current, [later, place]) => {
      const since = after(sentAt + later * minutes).toString();
      // It ends one minute after it begins.
      const end = after(sentAt + (later + 1) * minutes).toString();
      const asked = place === null ? toCheck(current) : current;
      return looked(asked, place, { kind: "absent", since }, end);
    }, publication);

  test.for<[what: string, before: number, readings: Reading[], Kind]>([
    [
      "two steps",
      6,
      [
        [1, 7],
        [2, 8],
      ],
      "uncertain",
    ],
    [
      "three steps",
      6,
      [
        [1, 7],
        [2, 8],
        [3, 9],
      ],
      "no-effect",
    ],
    [
      "two steps, and one that the team asked for between them",
      6,
      [
        [1, 7],
        [2, null],
        [3, 8],
      ],
      "uncertain",
    ],
    [
      "the same, and one more step",
      6,
      [
        [1, 7],
        [2, null],
        [3, 8],
        [4, 9],
      ],
      "no-effect",
    ],
    [
      "only what the team asked for, long after",
      6,
      [
        [60, null],
        [61, null],
        [62, null],
      ],
      "uncertain",
    ],
    ["the last step, 9 minutes after it left", 28, [[9, 30]], "unresolved"],
    ["the last step, 10 minutes after it left", 28, [[10, 30]], "no-effect"],
    [
      "the calendar is over, and the team asks 9 minutes after it left",
      28,
      [
        [2, 30],
        [9, null],
      ],
      "unresolved",
    ],
    [
      "the calendar is over, and the team asks 10 minutes after it left",
      28,
      [
        [2, 30],
        [10, null],
      ],
      "no-effect",
    ],
  ])("%s: %s", ([, before, readings, kind]) => {
    const publication = read(left(before), readings);
    expect(kindOf(publication)).toBe(kind);
    const unknown = kind === "uncertain" || kind === "unresolved";
    expect(publication.pullRequest!.sending !== null).toBe(unknown);
    expect(publication.isToCheck).toBe(false);
  });

  test("a reading that says nothing, in a step, and the count begins again", () => {
    const two = read(left(6), [
      [1, 7],
      [2, 8],
    ]);
    const lost = looked(two, 9, { kind: "unread" }, after(sentAt).toString());
    expect(
      kindOf(
        read(lost, [
          [4, 10],
          [5, 11],
        ]),
      ),
    ).toBe("uncertain");
    expect(
      kindOf(
        read(lost, [
          [4, 10],
          [5, 11],
          [6, 12],
        ]),
      ),
    ).toBe("no-effect");
    // The one that the team asked for is not among them.
    const asked = looked(toCheck(two), null, { kind: "unread" }, after(sentAt).toString());
    expect(kindOf(read(asked, [[4, 9]]))).toBe("no-effect");
  });

  test("the team asks while it leaves: there is still a reading to do", () => {
    const asked = toCheck(left(6));
    expect(looked(asked, 7, { kind: "uncertain" }, after(sentAt).toString()).isToCheck).toBe(true);
    // Nothing left: there is nothing to read, and nothing else may leave because of it.
    expect(looked(asked, 7, waits, after(sentAt).toString()).isToCheck).toBe(false);
    expect(toCheck(first).isToCheck).toBe(false);
  });
});
