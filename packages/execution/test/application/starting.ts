import type { AgentOrder, TurnMessage } from "../../src/application/agent-port.ts";
import type { Run } from "../../src/domain/run.ts";
import type { Move } from "../doubles/agent-script.ts";
import { nothing } from "../doubles/records.ts";
import { vi } from "vitest";
import { occurrence, sandbox } from "../invocation.ts";
import { flush } from "./ceasing.ts";
import { preparing } from "./preparing.ts";

export const says: Move = { say: "I begin." };
/** It goes on until somebody interrupts it. */
export const bash: Move = { calls: [{ tool: "bash", input: { command: "npm test" } }] };
export const delivers: Move = { deliver: { alerts: [] } };

/** The second attempt has its sandbox. `moves`: of each agent that gets a turn. `heard`: what each one was told, and with what it was created. */
export async function starting(
  change: Partial<Run> = {},
  moves: readonly Move[] = [says, delivers],
) {
  const heard: { readonly order: AgentOrder; readonly message: TurnMessage }[] = [];
  const place = preparing(
    { sandbox: sandbox(), occurrences: [occurrence({ queue: null })], ...change },
    nothing(),
    ({ order, message }) => {
      heard.push({ order, message });
      return moves;
    },
  );
  await place.startUnit();
  const controller = place.controller();
  /** What is due of the invocations, as the loop does it, while the time passes. */
  async function cease() {
    let isOver = false;
    const work = async () => {
      for (const object of controller.cease.objects())
        for (const operation of controller.cease.plan(object).due)
          await operation.run(new AbortController().signal);
    };
    const working = work().finally(() => (isOver = true));
    for (await flush(); !isOver; await flush()) await place.clock.advance(1000);
    await working;
  }
  /** Without the clock: until it is so. What goes to a sandbox is copied from real folders. */
  const reach = (isSo: () => boolean) => vi.waitUntil(isSo, { timeout: 5000, interval: 1 });
  /** What is due of the environment, as the loop does it: what the last agent did is saved, or the sandbox is left. */
  async function tend() {
    for (const object of controller.leave.objects())
      for (const operation of controller.leave.plan(object).due)
        await operation.run(new AbortController().signal);
  }
  /** The next agent is in its first turn. */
  async function work() {
    await tend();
    const count = place.run().invocations.length;
    const working = controller.look();
    await reach(() =>
      place
        .run()
        .invocations.slice(count)
        .some(({ turns }) => turns.length > 0),
    );
    // Until its first messages and calls are out.
    await flush();
    return { working };
  }
  const context = () => {
    const { message } = heard.at(-1)!;
    return message.kind === "begin" ? message.context : null;
  };
  return {
    ...place,
    ...controller,
    heard,
    cease,
    tend,
    reach,
    work,
    context,
    last: () => place.run().invocations.at(-1)!,
  };
}
export type Started = Awaited<ReturnType<typeof starting>>;
