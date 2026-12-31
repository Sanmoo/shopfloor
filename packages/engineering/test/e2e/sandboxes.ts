import { randomUUID } from "node:crypto";
import { systemClock } from "@factory/shared/clock";
import { assert, expect } from "vitest";
import type { engineeringFor } from "./engineering.ts";

/** Two sandboxes, without code, and what an agent does in them. */
export function sandboxesOf({
  sandboxOperation,
  sandboxSituation,
  clock,
}: Pick<
  Awaited<ReturnType<typeof engineeringFor>>,
  "sandboxOperation" | "sandboxSituation" | "clock"
>) {
  for (const sandbox of ["S1", "S2"]) {
    sandboxOperation.open(sandbox);
    sandboxSituation.situations.set(sandbox, { kind: "alive" });
  }
  return {
    /** The output of a script that runs there, as the agent would. */
    inside: async (script: string, resource = "S1", cwd = "/workspace/checkout") => {
      const command = { resource, id: randomUUID(), invocation: null, cwd, seconds: 60 };
      const argv = ["sh", "-c", script];
      const answer = await sandboxOperation.run({ ...command, argv, maxOutputBytes: 100_000 });
      assert(answer.kind === "finished", answer.kind);
      const [stdout, stderr] = [answer.stdout, answer.stderr].map((each) =>
        Buffer.from(each).toString().trim(),
      );
      expect([answer.exitCode, stderr]).toEqual([0, ""]);
      return stdout!;
    },
    /** The answer, while the clock goes on for who waits between two steps. */
    answered: async <Answer>(asked: Promise<Answer>): Promise<Answer> => {
      let isOver = false;
      const over = asked.finally(() => (isOver = true));
      // Who waits for it receives the failure, after the loop.
      over.catch(() => undefined);
      while (!isOver) {
        await clock.advance(10_000);
        await systemClock.sleep(5);
      }
      return await over;
    },
    /** It ended, and Resources knows it. */
    vanish: (sandbox: string) => {
      sandboxOperation.end(sandbox);
      sandboxSituation.situations.set(sandbox, { kind: "ceased" });
    },
  };
}
