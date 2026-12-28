import { AsyncLocalStorage } from "node:async_hooks";
import { createMutex } from "@factory/shared/mutex";
import { describe, expect, test, vi } from "vitest";
import { configurationValidationStandIn } from "../../api-test/configuration-validation.ts";
import { epochStandIn } from "../../api-test/epoch.ts";
import { checkConfiguration } from "../../src/adapters/configuration.ts";
import { createConfigurationApplication } from "../../src/application/configuration-application.ts";
import { createConfigurationView } from "../../src/application/configuration-view.ts";
import { createControl } from "../../src/application/control.ts";
import { added, changed, example } from "../domain/example.ts";
import { folderInMemory } from "../doubles/installation-folder.ts";
import { recordsInMemory } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";

const file = "/factory/config.yaml";
const commandOf = (number: number, epoch = 1) => ({
  command: { id: `${epoch}-${number}`, author: "ops" },
});
const five = added("piRetries: 5");
const seven = added("piRetries: 7");
const eight = added("piRetries: 8");

/** R1 is in force, with `piRetries: 5`, and the file says 7. */
async function installation() {
  const writes = endless();
  const files = new Map<string, string | null>([[file, five]]);
  const folder = folderInMemory(files, writes);
  const { configurations, controls, records, kept } = recordsInMemory(writes);
  const now = () => "2026-12-24T10:00:00.000Z";
  const wake = () => {};
  const validators = [configurationValidationStandIn(), configurationValidationStandIn()] as const;
  const whileUnchanged = createMutex(1);
  /** `watch`: receives each port and contract, and answers what is used in its place. */
  const create = (watch = <Port extends object>(port: Port) => port) =>
    createConfigurationApplication({
      file,
      folder: watch(folder),
      check: checkConfiguration,
      validators: validators.map(watch),
      configurations: watch(configurations),
      records: watch(records),
      epoch: watch(epochStandIn()),
      whileUnchanged,
      now,
      wake,
    });
  const view = createConfigurationView({ file, folder, check: checkConfiguration, configurations });
  const control = createControl({ controls, records, mode: "controller", now, wake });
  await create().apply(commandOf(1));
  files.set(file, seven);
  return { writes, files, kept, validators, whileUnchanged, create, view, control };
}

type Installation = Awaited<ReturnType<typeof installation>>;

// What `apply` calls, in order. The mutex is taken after the file is read.
const calls = ["received", "current", "read", "find", "validate", "validate", "find", "create"];
const points = calls.map((call, at) => ({ call, at, isBeforeMutex: at <= calls.indexOf("read") }));

/** Applies `piRetries: 7`. Just before the call number `at`, `event` happens. */
async function cross<Outcome>(
  at: number,
  event: (installation: Installation) => Outcome | Promise<Outcome>,
) {
  const crossed = await installation();
  const outside = AsyncLocalStorage.snapshot();
  const called: string[] = [];
  let outcome: Outcome | Promise<Outcome> | undefined;
  const watch = <Port extends object>(port: Port): Port =>
    new Proxy(port, {
      get:
        (target, name) =>
        (...values: unknown[]) => {
          const call = () =>
            (Reflect.get(target, name) as (...all: unknown[]) => unknown).apply(target, values);
          if (called.push(String(name)) !== at + 1) return call();
          outcome = outside(() => event(crossed));
          // The others do not wait: they are synchronous, or hold the mutex that the event may need.
          return name === "current" || name === "read"
            ? Promise.resolve(outcome).then(call)
            : call();
        },
    });
  const answer = await crossed.create(watch).apply(commandOf(2));
  expect(called.slice(0, at + 1)).toEqual(calls.slice(0, at + 1));
  return { ...crossed, answer, outcome: await outcome };
}

const applied = (after: string) => ({
  kind: "applied",
  revision: 2,
  changes: [{ path: "piRetries", before: "5", after }],
});

describe.each(points)("just before `$call`, call $at of `apply`", ({ at, isBeforeMutex }) => {
  test("the team edits the file again", async () => {
    const isRead = at > calls.indexOf("read");
    const { answer, view } = await cross(at, ({ files }) => void files.set(file, eight));

    expect(answer).toEqual(applied(isRead ? "7" : "8"));
    expect((await view.view()).declared).toEqual(
      isRead
        ? { state: "not-applied", changes: [{ path: "piRetries", before: "7", after: "8" }] }
        : { state: "applied" },
    );
  });

  test("another command applies the same file", async () => {
    const { answer, outcome, kept } = await cross(at, ({ create }) => create().apply(commandOf(3)));

    const [first, second] = isBeforeMutex ? [outcome, answer] : [answer, outcome];
    expect(first).toEqual(applied("7"));
    expect(second).toEqual({ kind: "nothing-to-apply" });
    expect(kept).toMatchObject({ revisions: [{ number: 2 }, { number: 1 }], changes: 2 });
  });

  test("the same command arrives again", async () => {
    const { answer, outcome, kept } = await cross(at, ({ create }) => create().apply(commandOf(2)));

    expect(answer).toEqual(applied("7"));
    expect(outcome).toEqual(answer);
    expect(kept).toMatchObject({ revisions: [{ number: 2 }, { number: 1 }], changes: 2 });
  });

  test("a stop begins", async () => {
    const { answer, kept } = await cross(at, ({ control }) => control.stopRequested());

    expect(answer).toEqual(applied("7"));
    expect(kept).toMatchObject({ control: { stop: "stopping" }, changes: 3 });
  });

  test("another module asks for the Configuration not to change", async () => {
    const { outcome } = await cross(at, ({ whileUnchanged, kept }) =>
      whileUnchanged(async () => kept.revisions[0]?.number),
    );

    expect(outcome).toBe(isBeforeMutex ? 1 : 2);
  });
});

test("the same command arrives again, and the file disappears before this one reads it", async () => {
  const { answer, outcome } = await cross(calls.indexOf("read"), async ({ files, create }) => {
    const first = await create().apply(commandOf(2));
    files.delete(file);
    return first;
  });

  expect(outcome).toEqual(applied("7"));
  expect(answer).toEqual(outcome);
});

describe.each([
  { kind: "applied", text: seven, command: commandOf(2), revisions: 2 },
  { kind: "refused", text: added("targets:"), command: commandOf(2), revisions: 1 },
  { kind: "nothing-to-apply", text: `${five}# ours`, command: commandOf(2), revisions: 1 },
  { kind: "stale-epoch", text: seven, command: commandOf(2, 0), revisions: 1 },
])("`$kind` is one write", ({ kind, text, command, revisions }) => {
  test.each([0, 1])("a fall after %i of them, and the same command again", async (last) => {
    const { writes, files, kept, create } = await installation();
    files.set(file, text);
    const before = writes.done;
    writes.last = before + last;
    const answer = await create()
      .apply(command)
      .catch(() => null);
    const happened = last === 0 ? 1 : revisions;
    expect(kept.revisions).toHaveLength(happened);
    expect(kept.changes).toBe(happened);

    writes.last = Number.POSITIVE_INFINITY;
    const repeated = await create().apply(command);
    expect(repeated.kind).toBe(kind);
    expect(answer).toEqual(last === 0 ? null : repeated);
    expect(writes.done).toBe(before + 1);
    expect(kept.revisions).toHaveLength(revisions);
    expect(kept.changes).toBe(revisions);
  });
});

test("a module that breaks leaves nothing behind, and the next `apply` enters", async () => {
  const { validators, kept, create } = await installation();
  vi.spyOn(validators[1], "validate").mockRejectedValueOnce(new Error("broken"));

  await expect(create().apply(commandOf(2))).rejects.toThrow("broken");
  expect(kept).toMatchObject({ revisions: [{ number: 1 }], changes: 1 });

  expect(await create().apply(commandOf(2))).toEqual(applied("7"));
});

test("the modules receive the candidate and what is in force, with the defaults", async () => {
  const { files, validators, create } = await installation();
  const main = {
    name: "main",
    type: "lizard",
    capacity: 1,
    key: "lizard-key",
    project: "prj_123",
    region: "us-east-1",
    size: "small",
  };
  const first = { references: ["github-app.pem", "lizard-key"], sandboxProviders: [main] };
  const second = {
    references: ["a-key", "github-app.pem"],
    sandboxProviders: [
      { ...main, key: "a-key", size: "big" },
      { ...main, name: "reserva", capacity: 0, key: "a-key" },
    ],
  };

  files.set(file, `${example}    region: us-east-1\n`);
  await create().apply(commandOf(2));
  const reserva =
    "  - { name: reserva, type: lizard, capacity: 0, key: a-key, project: prj_123 }\n";
  files.set(file, `${changed("lizard-key", "a-key")}    size: big\n${reserva}`);
  await create().apply(commandOf(3));

  for (const { requests } of validators) {
    expect(requests).toEqual([
      { candidate: first, current: null },
      // To write a default is not a change for them.
      { candidate: first, current: first },
      { candidate: second, current: first },
    ]);
  }
});

test.each([
  ["acceptable", seven],
  ["nothing-to-apply", five],
  ["refused", added("targets:")],
  ["unreadable", null],
])("`check` that answers `%s` writes nothing", async (kind, text) => {
  const { writes, files, create } = await installation();
  files.set(file, text);
  const before = writes.done;

  expect((await create().check()).kind).toBe(kind);
  expect(writes.done).toBe(before);
});
