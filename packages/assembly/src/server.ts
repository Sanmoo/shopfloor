import { once } from "node:events";
import { chmod, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { text } from "node:stream/consumers";
import { finished } from "node:stream/promises";
import type { Log } from "@factory/shared/log";
import type { Exposed } from "./exposed.ts";

export type Server = {
  /** Accepts nothing else, and waits for the answers in course, but not after `late`. */
  close(late: Promise<void>): Promise<void>;
};

/** Attends the CLI. Only with the lock: a socket that is already there is of who fell. `find`: by '<subject>.<function>'. */
export async function startServer(deps: {
  readonly socket: string;
  readonly release: string;
  readonly log: Log;
  readonly find: (name: string) => Exposed | undefined;
}): Promise<Server> {
  const { socket, release, log, find } = deps;
  const inCourse = new Set<Promise<void>>();
  let isClosing = false;

  async function resultOf(request: IncomingMessage, body: string): Promise<[number, string]> {
    if (request.headers["x-factory-release"] !== release) return [409, JSON.stringify({ release })];
    const name = (request.url ?? "").slice(1).replace("/", ".");
    const asked = find(name);
    if (!asked) return [404, ""];
    try {
      return [200, JSON.stringify(await asked(JSON.parse(body)))];
    } catch (error) {
      log({ code: "request-failed", function: name, error });
      return [500, ""];
    }
  }

  async function answer(request: IncomingMessage, body: string, response: ServerResponse) {
    const [status, content] = await resultOf(request, body);
    response.writeHead(status, { connection: "close" }).end(content);
    await finished(response).catch(() => {
      // The client left. What it asked was done, and the same command tells it.
    });
  }

  const server = createServer(async (request, response) => {
    // undefined: the client left before the end, and there is nobody to tell.
    const body = await text(request).catch(() => undefined);
    if (body === undefined || isClosing) {
      response.destroy();
      return;
    }
    const answered = answer(request, body, response);
    inCourse.add(answered);
    await answered;
    inCourse.delete(answered);
  });

  await rm(socket, { force: true });
  await once(server.listen(socket), "listening");
  await chmod(socket, 0o600);

  return {
    async close(late) {
      isClosing = true;
      await Promise.race([Promise.all(inCourse), late]);
      // Only now: it cuts at once an answer that was written and has not arrived whole.
      server.close();
      server.closeAllConnections();
    },
  };
}
