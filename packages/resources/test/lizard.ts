import { once } from "node:events";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { gunzipSync } from "node:zlib";
import { controlledClock } from "@factory/shared/controlled-clock";
import { createLog } from "@factory/shared/log";
import { onTestFinished } from "vitest";
import { createAsk } from "../src/adapters/lizard/ask.ts";
import { createLizard } from "../src/adapters/lizard/provider.ts";
import { createTransport, type Target } from "../src/adapters/lizard/transport.ts";
import type { Access } from "../src/application/sandbox-provider.ts";

/** What the server answers to one request. A string body goes as it is. */
export type Answer = {
  readonly status: number;
  readonly headers?: Record<string, string>;
  readonly body: unknown;
};
export type Request = { readonly method: string; readonly path: string; readonly body?: unknown };
type Sample = { readonly request: Request; readonly response: Answer };

/** One exchange with the real Lizard. A large body was kept compressed. */
export function sample(name: string): Sample {
  const file = new URL(`samples/lizard/${name}.json`, import.meta.url);
  const { request, response } = JSON.parse(readFileSync(file, "utf8")) as Sample;
  const { compressed, content } = Object(response.body) as { compressed?: string; content: string };
  const body = compressed ? gunzipSync(Buffer.from(content, "base64")).toString() : response.body;
  return { request, response: { ...response, body } };
}

/** The answer of a sample, with some fields of the body changed. */
export function variant(name: string, fields: object, status?: number): Answer {
  const { response } = sample(name);
  return { status: status ?? response.status, body: { ...(response.body as object), ...fields } };
}

/** The samples have the project with this name. */
export const access: Access = {
  key: "liz_marked-value\n",
  project: "[projectId]",
  region: "us-east-1",
  size: "large",
};

async function requestOf(message: IncomingMessage): Promise<Request> {
  const { method = "", url = "" } = message;
  const [path = "", search] = url.split("?");
  const text = (await buffer(message)).toString();
  return {
    method,
    path: decodeURIComponent(path) + (search === undefined ? "" : `?${search}`),
    ...(text === "" ? {} : { body: JSON.parse(text) as unknown }),
  };
}

/** A Lizard in this machine, with the real SDK in front of it. */
export async function lizard() {
  /** What it answers next, in order. A function decides when. After them, the connection falls. */
  const answers: (Answer | (() => Promise<Answer>))[] = [];
  const requests: Request[] = [];
  const keys = new Set<unknown>();
  const listener: RequestListener = async (message, response) => {
    keys.add(message.headers["x-api-key"]);
    requests.push(await requestOf(message));
    const next = answers.shift();
    if (next === undefined) return message.socket.destroy();
    const { status, headers, body } = typeof next === "function" ? await next() : next;
    response.writeHead(status, { "content-type": "application/json", ...headers });
    return response.end(
      typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body),
    );
  };
  const server = createServer(listener).listen(0, "127.0.0.1");
  await once(server, "listening");
  const apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const clock = controlledClock("2026-12-30T10:00:00.000Z");
  const lines: string[] = [];
  const log = createLog(
    "resources",
    clock,
    () => {},
    (line) => lines.push(line),
  );
  const folder = await mkdtemp(join(tmpdir(), "resources-lizard-"));
  const program = join(folder, "factory-sandbox");
  await writeFile(program, "the program");
  const provider = createLizard({ clock, log, program, apiUrl });
  onTestFinished(async () => {
    await provider.close();
    await rm(folder, { recursive: true });
    server.closeAllConnections();
    server.close();
  });

  const target: Target = { key: access.key, instance: "i-7", resource: "r1", upload: null };
  return {
    answers,
    requests,
    keys,
    clock,
    lines,
    provider,
    transport: createTransport(createAsk(clock, apiUrl), target),
  };
}
