import { request } from "node:http";
import { text } from "node:stream/consumers";
import type { Clock } from "@factory/shared/clock";

type Controller = { readonly socket: string; readonly release: string; readonly clock: Clock };

/** In the place of an answer that did not come. In `timed-out`, `dropped` and `failed`, what was asked may have been done. */
export class NoAnswer extends Error {
  readonly reason: "timed-out" | "dropped" | "failed" | "not-exposed" | "other-release";
  /** The one of the Controller, with `other-release`. */
  readonly release: string | null;
  constructor(reason: NoAnswer["reason"], release: string | null = null, options?: ErrorOptions) {
    super(`the Controller gave no answer: ${reason}`, options);
    this.reason = reason;
    this.release = release;
  }
}

/** One request, in a connection of its own. Rejects if the whole answer does not come. */
function send(
  { socket, release }: Controller,
  asked: { method: "GET" | "POST"; path: string; body?: string },
  signal: AbortSignal,
): Promise<{ status: number | undefined; content: string }> {
  const { promise, resolve, reject } = Promise.withResolvers<Awaited<ReturnType<typeof send>>>();
  const { method, path, body } = asked;
  const headers = { "x-factory-release": release };
  const options = { socketPath: socket, agent: false, method, path, headers, signal };
  request(options, (response) => {
    text(response).then((content) => resolve({ status: response.statusCode, content }), reject);
  })
    .on("error", reject)
    .end(body);
  return promise;
}

/** undefined: it did not end in time, and `signal` aborted. */
async function within<T>(
  clock: Clock,
  ms: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T | undefined> {
  const ending = new AbortController();
  const late = clock.sleep(ms, ending.signal).then(() => undefined);
  try {
    return await Promise.race([work(ending.signal), late]);
  } finally {
    ending.abort();
  }
}

/** Whether the Controller answers, for up to 5 s. It asks for nothing: a request to one that is stuck stays in its line, and would run
 *  after the CLI had said that nothing was sent. */
export async function isAttending(controller: Controller): Promise<boolean> {
  const { clock } = controller;
  const hasAnswered = await within(clock, 5_000, async (signal) => {
    while (!signal.aborted) {
      try {
        await send(controller, { method: "GET", path: "/" }, signal);
        return true;
      } catch {
        // It is still starting, or already leaving.
        await clock.sleep(100, signal);
      }
    }
    return false;
  });
  return hasAnswered === true;
}

/** The answer of the contract. Everything else is a `NoAnswer`. `name`: '<subject>.<function>'. */
export async function callController(
  controller: Controller & { readonly seconds: number },
  name: string,
  argument: unknown = null,
): Promise<unknown> {
  const asked = {
    method: "POST",
    path: `/${name.replace(".", "/")}`,
    body: JSON.stringify(argument),
  } as const;
  const answer = await within(controller.clock, controller.seconds * 1000, (signal) =>
    send(controller, asked, signal),
  ).catch((cause: unknown) => {
    throw new NoAnswer("dropped", null, { cause });
  });
  if (!answer) throw new NoAnswer("timed-out");
  const { status, content } = answer;
  if (status === 200) return JSON.parse(content);
  if (status === 404) throw new NoAnswer("not-exposed");
  if (status !== 409) throw new NoAnswer("failed");
  throw new NoAnswer("other-release", (JSON.parse(content) as { release: string }).release);
}
