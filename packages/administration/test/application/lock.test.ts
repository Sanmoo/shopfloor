import { controlledClock } from "@factory/shared/controlled-clock";
import { expect, test } from "vitest";
import { takeLock } from "../../src/application/lock.ts";
import type { Holder } from "../../src/application/ports.ts";
import { lockInMemory } from "../doubles/installation-lock.ts";

const controller: Holder = { holder: "controller", pid: 4321 };
const cli: Holder = { holder: "cli", pid: 8765 };

/** `answers` stays empty while the request waits. */
function ask(who: Holder["holder"], file: Holder | null, alive: readonly number[]) {
  const clock = controlledClock("2026-12-24T10:00:00.000Z");
  const lock = lockInMemory(file, alive);
  const answers: unknown[] = [];
  takeLock(who, lock, clock).then(
    (answer) => answers.push(answer),
    (error) => answers.push(error),
  );
  return { clock, lock, answers };
}

test.each(["controller", "cli"] as const)(
  "of a live Controller: the %s is refused at once",
  async (who) => {
    const { clock, answers } = ask(who, controller, [controller.pid]);
    await clock.advance(0);
    expect(answers).toEqual([{ kind: "busy", ...controller }]);
  },
);

test("of a CLI that gives it back after 29 s: the Controller gets it in less than 1 s", async () => {
  const { clock, lock, answers } = ask("controller", cli, [cli.pid]);
  await clock.advance(29_000);
  expect(answers).toEqual([]);

  lock.isFree = true;
  await clock.advance(999);
  expect(answers).toEqual([{ kind: "held", release: expect.any(Function) as unknown }]);
});

test.each([
  ["controller", 30_000],
  ["cli", 5_000],
] as const)("of a CLI that keeps it: the %s gives up after %i ms", async (who, wait) => {
  const { clock, answers } = ask(who, cli, [cli.pid]);
  await clock.advance(wait - 1);
  expect(answers).toEqual([]);

  await clock.advance(1);
  expect(answers).toEqual([{ kind: "busy", ...cli }]);
});

test("the file still cites a Controller that no longer exists: the new one waits for who has the lock", async () => {
  const { clock, lock, answers } = ask("controller", controller, [cli.pid]);
  await clock.advance(2_000);
  expect(answers).toEqual([]);

  lock.file = cli;
  await clock.advance(27_999);
  expect(answers).toEqual([]);
  await clock.advance(1);
  expect(answers).toEqual([{ kind: "busy", ...cli }]);
});

test.each([
  ["is empty", null],
  ["cites a process that does not exist", cli],
])("a file that %s until the end is a defect", async (_name, file) => {
  const { clock, answers } = ask("cli", file, []);
  await clock.advance(4_999);
  expect(answers).toEqual([]);

  await clock.advance(1);
  expect(answers).toEqual([expect.any(Error)]);
});
