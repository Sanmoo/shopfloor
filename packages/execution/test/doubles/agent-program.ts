import { spawn } from "node:child_process";
import { readFileSync, readdirSync, statSync, writeFileSync, writeSync } from "node:fs";
import { openChannel, type Port } from "../../src/adapters/agent/channel.ts";
import type { AgentHost, AgentOrder, TurnEnd } from "../../src/application/agent-port.ts";
import type { Task } from "./agent-task.ts";

const attempt = (act: () => string | string[]) => {
  try {
    return act();
  } catch (error) {
    return (error as NodeJS.ErrnoException).code ?? String(error);
  }
};
const look = (path: string) =>
  statSync(path).isDirectory() ? readdirSync(path).toSorted() : readFileSync(path, "utf8");

const stopped = Promise.withResolvers<TurnEnd>();

async function perform(task: Task, order: AgentOrder, host: AgentHost): Promise<TurnEnd> {
  switch (task.do) {
    case "tell-order":
      return { kind: "delivered", output: JSON.parse(JSON.stringify(order)) };
    case "look": {
      const seen = task.at.map((path) => [path, attempt(() => look(path))] as const);
      const written = task.write.map((path) => [
        path,
        attempt(() => {
          writeFileSync(path, "by the agent");
          return "written";
        }),
      ]);
      const output = {
        seen: Object.fromEntries(seen),
        written: Object.fromEntries(written),
        variables: { ...process.env } as Record<string, string>,
      };
      return { kind: "delivered", output };
    }
    case "leave-grandchild": {
      // It ends by itself: when a test fails, nobody else can kill it.
      const loop = "trap '' TERM INT HUP; for second in $(seq 15); do sleep 1; done";
      spawn("/bin/sh", ["-c", loop], { detached: true, stdio: "ignore", env: {} }).unref();
      return { kind: "nothing-delivered" };
    }
    case "copy-by-host": {
      const read = await host.readFile({ call: "1", path: "from" });
      if (read.kind !== "read") throw new Error("the test always gives it");
      await host.writeFile({ call: "1", path: "to", content: read.content });
      return { kind: "nothing-delivered" };
    }
    case "write-and-wait":
      host
        .writeFile({ call: "1", path: "to", content: new Uint8Array(task.bytes) })
        .catch(() => undefined);
      return await stopped.promise;
    case "ask-and-freeze": {
      const told = Promise.withResolvers<void>();
      for (let time = 0; time < task.times; time++) {
        host.readFile({ call: "1", path: "from" }).catch(() => undefined);
      }
      // By hand, to know when it left. Another `ready` would be refused when the process has already died.
      process.send?.({ kind: "ask", id: 0, what: "counted", with: [] }, () => told.resolve());
      await told.promise;
      // It ends by itself, when a test fails.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15_000);
      return await stopped.promise;
    }
    case "say":
      process.send?.(task.message);
      return await stopped.promise;
    case "complain-and-die":
      writeSync(2, `${"x".repeat(task.bytes)}the end`);
      return process.exit(7);
    case "wait":
      return await stopped.promise;
  }
}

openChannel(process as Port, async (order, host) => {
  if (order.agent.name === "refused") return { kind: "not-started", reason: "no such model" };
  return {
    kind: "ready",
    turn: async (message) => {
      const text = message.kind === "begin" ? message.prompt : message.text;
      return await perform(JSON.parse(text), order, host);
    },
    stop: async () => stopped.resolve({ kind: "stopped" }),
  };
});
