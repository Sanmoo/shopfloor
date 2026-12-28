import { describe, expect, test } from "vitest";
import { createControl } from "../../src/application/control.ts";
import type { Control } from "../../src/domain/control.ts";
import { neverStarted, recordsInMemory } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";

const now = "2026-12-24T22:00:00.000Z";
const running: Control = { ...neverStarted, startedAt: "2026-12-24T10:00:00.000Z" };
const stopping: Control = { ...running, stop: "stopping", stopChange: 1, stoppingAt: now };

type Acts = ReturnType<typeof createControl>;

const signal = async (control: Acts) => control.stopRequested();
const start = (control: Acts) => control.recover();
const command = (id: string) => (control: Acts) =>
  control.installationControl.stop({ command: { id, author: "ops" } });

describe.each<{
  name: string;
  act: (control: Acts) => Promise<unknown>;
  mode?: "controller" | "cli";
  before: Control;
  after: Control;
  changes: number;
  answer?: { kind: string };
}>([
  { name: "the signal of the host", act: signal, before: running, after: stopping, changes: 1 },
  {
    name: "the start of the Controller",
    act: start,
    before: stopping,
    after: { ...running, startedAt: now },
    changes: 1,
  },
  {
    name: "the stop that the team asks for",
    act: command("1-1"),
    before: running,
    after: stopping,
    changes: 1,
    answer: { kind: "stopping" },
  },
  {
    name: "the stop asked without a Controller",
    act: command("1-1"),
    mode: "cli",
    before: running,
    after: running,
    changes: 0,
    answer: { kind: "not-running" },
  },
  {
    name: "the stop of an old Epoch",
    act: command("0-1"),
    before: running,
    after: running,
    changes: 0,
    answer: { kind: "stale-epoch" },
  },
])("$name is one write", ({ act, mode = "controller", before, after, changes, answer }) => {
  test.each([0, 1])("a fall after %i of them, and once more", async (last) => {
    const writes = { done: 0, last };
    const { controls, records, kept } = recordsInMemory(writes);
    kept.control = before;
    kept.failures.add("stop");
    const wake = () => {};
    const control = createControl({ controls, records, mode, now: () => now, wake });
    const happened = await act(control).then(
      () => true,
      () => false,
    );
    expect(happened).toBe(last === 1);
    expect(writes.done).toBe(last);
    expect(kept).toMatchObject(
      happened ? { control: after, changes } : { control: before, changes: 0 },
    );
    // What failed in an old stop is gone if, and only if, this one changed something.
    expect(kept.failures.size).toBe(happened && changes === 1 ? 0 : 1);

    Object.assign(writes, endless());
    expect(await act(control)).toEqual(answer);
    expect(kept).toMatchObject({ control: after, changes });
  });
});
