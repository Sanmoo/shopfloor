// The steps of `scenarios.feature`. They run inside `scenarios.test.ts`, in a Vitest of their own,
// because part of them has to fail.
import { join } from "node:path";
import { expect } from "vitest";
import { scenarios } from "../../src/scenarios/index.ts";

const begin = async () => ({ total: 0, changedAt: "" });

scenarios(
  join(import.meta.dirname, "scenarios.test.ts"),
  begin,
  {
    "que a conta começa em {int}": (world, start) => {
      world.total += start;
    },
    "às {time} alguém soma estes números:": (world, time, rows) => {
      world.changedAt = time;
      for (const [number] of rows) world.total += Number(number);
    },
    "o total é {int}": async ({ total }, expected) => {
      await Promise.resolve();
      expect(total).toBe(expected);
    },
    "o total é {int}, e a conta segue": ({ total }, expected) => {
      expect.soft(total).toBe(expected);
    },
    "o {code} de {word} mudou às {time}": ({ changedAt }, code, word, time) => {
      expect([code, word, time]).toEqual(["total", "Ana", changedAt]);
    },
    // The message of this error does not let itself be changed.
    "alguém interrompe a conta": () => AbortSignal.abort().throwIfAborted(),
  },
  {
    "alguém olha a conta": () => {},
    // Only other files would say it.
    "alguém apaga a conta": () => {},
  },
);
