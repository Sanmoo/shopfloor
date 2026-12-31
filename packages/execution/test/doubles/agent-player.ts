import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeSync } from "node:fs";
import { openChannel, type Port } from "../../src/adapters/agent/channel.ts";
import { readSession } from "../../src/adapters/pi/session.ts";
import type { AgentHost, TurnEnd } from "../../src/application/agent-port.ts";
import type { Act } from "./agent-play.ts";

const sample = "/factory/packages/execution/test/samples/session.jsonl";
const turns = JSON.parse(process.argv[2]!) as readonly (readonly Act[])[];
const stopped = Promise.withResolvers<TurnEnd>();

async function call(
  host: AgentHost,
  tool: string,
  act: (call: string) => Promise<unknown>,
): Promise<void> {
  const begun = await host.beginCall({ tool, delegation: null, inScript: false });
  if (begun.kind === "refused") return;
  await act(begun.call);
  await host.endCall(begun.call);
}

/** What ends the turn, if this does. */
async function perform(act: Act, host: AgentHost): Promise<TurnEnd | undefined> {
  switch (act.do) {
    case "talk": {
      mkdirSync("/sessions/activity", { recursive: true });
      copyFileSync(sample, "/sessions/activity/session.jsonl");
      const talk = readSession(readFileSync(sample, "utf8"));
      if (talk.kind === "unreadable") throw new Error("the sample cannot be read");
      const told = talk.messages.slice(0, talk.messages.length - act.untold);
      await host.counted(told.map((each) => ({ ...each, delegation: null, delivers: false })));
      return undefined;
    }
    case "bash":
      await call(host, "bash", (id) => host.run({ call: id, command: act.command, seconds: null }));
      return undefined;
    case "complain-and-die":
      writeSync(2, act.text);
      return process.exit(7);
    case "leave-grandchild": {
      // It ends by itself: when a test fails, nobody else can kill it.
      const loop = "trap '' TERM INT HUP; for second in $(seq 15); do sleep 1; done";
      spawn("/bin/sh", ["-c", loop], { detached: true, stdio: "ignore", env: {} }).unref();
      return undefined;
    }
    case "deliver":
      await call(host, "deliverResult", async () => undefined);
      return { kind: "delivered", output: act.output };
  }
}

openChannel(process as Port, async ({ session }, host) => {
  let turn = session === null ? 0 : 1;
  return {
    kind: "ready",
    async turn() {
      for (const act of turns[turn++] ?? []) {
        const end = await Promise.race([perform(act, host), stopped.promise]);
        if (end) return end;
      }
      return { kind: "nothing-delivered" };
    },
    stop: async () => stopped.resolve({ kind: "stopped" }),
  };
});
