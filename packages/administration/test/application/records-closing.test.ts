import { describe, expect, test, vi } from "vitest";
import { recordsClosureStandIn } from "../../api-test/records-closure.ts";
import { createRecordsClosing } from "../../src/application/records-closing.ts";
import { folderInMemory } from "../doubles/installation-folder.ts";
import { recordsInMemory } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";

const stateFile = "/factory/records/state.json";
const born = { format: 1, release: "0.1.0", createdAt: "2026-12-24T10:00:00.000Z" };
const before = "2026-12-26T09:00:00.000Z";
const now = "2026-12-26T18:00:00.000Z";
const later = "2026-12-26T19:00:00.000Z";
const items = [{ subject: "Trabalho W1", cause: "não terminou", action: "conclua ou cancele" }];

/** Nobody has anything pending, and each one has a unit that was never published. */
function installation(closedAt: string | null) {
  const writes = endless();
  const files = new Map<string, string | null>([
    [stateFile, JSON.stringify({ ...born, closedAt })],
  ]);
  const { controls, records } = recordsInMemory(writes);
  const modules = { execution: recordsClosureStandIn(), resources: recordsClosureStandIn() };
  modules.execution.answer = { kind: "nothing-pending", unpublished: ["W2"] };
  modules.resources.answer = { kind: "nothing-pending", unpublished: ["W3"] };
  const time = { now };
  /** Again over the same records, as another command of the CLI. */
  const create = (mode: "controller" | "cli" = "cli") =>
    createRecordsClosing({
      recordsClosure: modules,
      folder: folderInMemory(files, writes),
      stateFile,
      controls,
      records,
      mode,
      now: () => time.now,
    });
  const state = () => JSON.parse(files.get(stateFile)!) as unknown;
  return { writes, files, modules, time, create, state };
}

type Acts = ReturnType<typeof createRecordsClosing>["acts"];

const close =
  (id = "1-1") =>
  (acts: Acts) =>
    acts.closeRecords({ command: { id, author: "ops" } });
const reopen =
  (id = "1-1") =>
  (acts: Acts) =>
    acts.reopenRecords({ command: { id, author: "ops" } });

describe.each<{
  name: string;
  act: (acts: Acts) => Promise<unknown>;
  mode?: "controller" | "cli";
  /** `closedAt` before the act, and after each of its writes. */
  marks: readonly (string | null)[];
  answer: { kind: string; unpublished?: string[] };
}>([
  {
    name: "closing",
    act: close(),
    marks: [null, now, now],
    answer: { kind: "closed", unpublished: ["W2", "W3"] },
  },
  {
    name: "closing what is closed",
    act: close(),
    marks: [before, before],
    answer: { kind: "closed", unpublished: ["W2", "W3"] },
  },
  { name: "reopening", act: reopen(), marks: [before, null, null], answer: { kind: "reopened" } },
  {
    name: "reopening what is open",
    act: reopen(),
    marks: [null, null],
    answer: { kind: "reopened" },
  },
  {
    name: "closing with a Controller",
    act: close(),
    mode: "controller",
    marks: [null, null],
    answer: { kind: "controller-running" },
  },
  {
    name: "closing in an old Epoch",
    act: close("0-1"),
    marks: [null, null],
    answer: { kind: "stale-epoch" },
  },
])("$name", ({ act, mode, marks, answer }) => {
  const count = marks.length - 1;

  test.each(marks.keys().toArray())("a fall after %i writes, and once more", async (last) => {
    const { writes, modules, time, create, state } = installation(marks[0]!);
    writes.last = last;
    const happened = await act(create(mode).acts).then(
      () => true,
      () => false,
    );
    expect(happened).toBe(last === count);
    expect(writes.done).toBe(last);
    expect(state()).toEqual({ ...born, closedAt: marks[last] });

    Object.assign(writes, endless());
    time.now = later;
    expect(await act(create(mode).acts)).toEqual(answer);
    // What the first one marked stays. If it marked nothing, the instant is of the second one.
    const closedAt = last === 0 && marks[count] === now ? later : marks[count];
    expect(state()).toEqual({ ...born, closedAt });

    // And it is recorded: whatever changes, the answer is the same.
    modules.execution.answer = { kind: "pending", items };
    expect(await act(create().acts)).toEqual(answer);
    expect(state()).toEqual({ ...born, closedAt });
  });
});

describe("closing, while only one module", () => {
  test.each([
    { answer: { kind: "pending", items }, shown: { answer: "pending", items, reason: null } },
    {
      answer: { kind: "inconclusive", reason: "o registro não pode ser lido" },
      shown: { answer: "inconclusive", items: [], reason: "o registro não pode ser lido" },
    },
  ] as const)("answers `$answer.kind`, marks nothing", async ({ answer, shown }) => {
    const { modules, create, state } = installation(null);
    modules.resources.answer = answer;

    expect(await close()(create().acts)).toEqual({
      kind: "pending",
      waiting: [{ participant: "resources", ...shown }],
    });
    expect(state()).toEqual({ ...born, closedAt: null });
  });

  test("breaks, marks nothing, and the same command tries again", async () => {
    const { writes, modules, create, state } = installation(null);
    vi.spyOn(modules.resources, "check").mockRejectedValueOnce(new Error("broken"));

    await expect(close()(create().acts)).rejects.toThrow("broken");
    expect(writes.done).toBe(0);
    expect(await close()(create().acts)).toMatchObject({ kind: "closed" });
    expect(state()).toEqual({ ...born, closedAt: now });
  });
});

test("a `state.json` that cannot be read is never replaced", async () => {
  const { writes, files, create } = installation(null);
  files.set(stateFile, "{");

  await expect(close()(create().acts)).rejects.toThrow(stateFile);
  await expect(reopen()(create().acts)).rejects.toThrow(stateFile);
  expect(writes.done).toBe(0);
});
