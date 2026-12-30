import { systemClock } from "@factory/shared/clock";
import { bridge } from "../agent-process/bridge.ts";
import { openChannel, type Port } from "./channel.ts";
import { openAgent } from "./open.ts";

openChannel(
  process as Port,
  openAgent({ pi: "/pi", sessions: "/sessions", clock: systemClock, bridge }),
);
