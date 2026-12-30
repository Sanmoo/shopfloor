import { Sandbox } from "@lizard-build/sdk";
import { z } from "zod";
import type { SandboxTransport } from "../sandbox-transport.ts";
import { type Ask, parsed } from "./ask.ts";

const socket = "/run/factory.sock";
const pieceSeconds = 300;

const executed = z.object({
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.int(),
  truncated: z.boolean().optional(),
});

export type Target = {
  readonly key: string;
  readonly instance: string;
  readonly resource: string;
  /** What to put in the instance before it starts, or null if it came from an image, which has it. */
  readonly upload: (() => Promise<Uint8Array>) | null;
};

/** How to reach the program inside one instance of Lizard. */
export function createTransport(ask: Ask, target: Target): SandboxTransport {
  const { key, instance, resource, upload } = target;
  // Where the construction leaves the files of the image. In the instance that constructs, the program sees the machine.
  const root = upload === null ? "/img/rootfs" : "";
  const program = `${root}/factory/program`;
  const pathOf = (name: string) => `${root}/factory/transfers/${name}`;

  const inside = <Answer>(seconds: number, work: (sandbox: Sandbox) => Promise<Answer>) =>
    ask(key, seconds, (connection) => work(new Sandbox({ ...connection, sandboxId: instance })));

  const execute = (seconds: number, argv: string[], envs: Record<string, string> = {}) =>
    inside(seconds, async ({ process }) => {
      const answer = await process.exec(argv, { envs, timeoutMs: seconds * 1000 });
      const { stdout, stderr, exitCode, truncated } = parsed(executed, answer);
      if (exitCode === -1 || truncated) throw new Error("Lizard cut the command or its output");
      if (exitCode !== 0) throw new Error(`the program ended with ${exitCode}: ${stderr}`);
      return stdout;
    });
  const write = (path: string, content: Uint8Array) =>
    inside(pieceSeconds, ({ fs }) => fs.write(path, content));

  return {
    async start() {
      if (upload !== null) {
        // Another name, because the one that already runs cannot be written over.
        await write(`${program}.new`, await upload());
        const install = 'chmod 755 "$0.new" && mv -f "$0.new" "$0"';
        await execute(30, ["sh", "-c", install, program]);
      }
      const inRoot = root === "" ? [] : ["--root", root];
      const serve = [program, "serve", "--socket", socket, ...inRoot];
      await execute(30, [...serve, "--resource", resource, "--detach"]);
    },
    exchange: (request, waitSeconds) =>
      execute(
        waitSeconds === undefined ? 30 : waitSeconds + 15,
        [program, "call", "--socket", socket],
        "text" in request
          ? { FACTORY_REQUEST: request.text }
          : { FACTORY_REQUEST_FILE: pathOf(request.name) },
      ),
    write: (name, content) => write(pathOf(name), content),
    read: (name, maxBytes) =>
      inside(pieceSeconds, async ({ fs }) => {
        const content = await fs.readBytes(pathOf(name));
        if (content.length > maxBytes) throw new Error(`the piece has ${content.length} bytes`);
        return content;
      }),
  };
}
