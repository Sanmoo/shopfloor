import { describe, expect, test } from "vitest";
import { createControl } from "../../src/application/control.ts";
import type { Control } from "../../src/domain/control.ts";
import { recordsInMemory } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";

const now = "2026-12-24T22:00:00.000Z";
const running: Control = { stop: "running", startedAt: "2026-12-24T10:00:00.000Z", epoch: 1 };
const stopping: Control = { ...running, stop: "stopping" };

type Acts = ReturnType<typeof createControl>;

describe.each([
  {
    name: "the signal of the host",
    act: async (control: Acts) => control.stopRequested(),
    before: running,
    after: stopping,
  },
  {
    name: "the start of the Controller",
    act: (control: Acts) => control.recover(),
    before: stopping,
    after: { ...running, startedAt: now },
  },
])("$name is one write", ({ act, before, after }) => {
  test.each([0, 1])("a fall after %i of them, and once more", async (last) => {
    const writes = { done: 0, last };
    const { controls, kept } = recordsInMemory(writes);
    kept.control = before;
    const control = createControl({ controls, mode: "controller", now: () => now });
    const happened = await act(control).then(
      () => true,
      () => false,
    );
    expect(happened).toBe(last === 1);
    expect(kept).toMatchObject(
      happened ? { control: after, changes: 1 } : { control: before, changes: 0 },
    );

    Object.assign(writes, endless());
    await act(control);
    expect(kept).toMatchObject({ control: after, changes: 1 });
  });
});
