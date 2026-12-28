import { setTimeout as sleep } from "node:timers/promises";
import { keepExchange } from "./samples.ts";

/** One request of the SDK, and what came. */
export interface Exchange {
  readonly request: { readonly method: string; readonly path: string; readonly body?: unknown };
  readonly response: {
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
    readonly body: unknown;
  };
}

/**
 * Every request of the SDK passes here until `close`. It gives a deadline to the ones that have none, repeats what
 * can be repeated, stops when `interruption` aborts, and knows the last exchange. An error never has the headers in
 * it, because of the key.
 */
export function watchHttp(interruption: AbortSignal) {
  const { fetch } = globalThis;
  let current: AbortSignal | undefined = interruption;
  let last: (() => Exchange) | undefined;

  const ask = async (input: string | URL | Request, init: RequestInit): Promise<Response> => {
    const { method = "GET", signal } = init;
    const { pathname, search } = addressOf(input);
    const patience = isCreation(method, pathname) ? later(current, 60_000) : current;
    const deadline = AbortSignal.timeout(pathname.endsWith("/files") ? 600_000 : 120_000);
    const stops = [signal ?? deadline, patience].filter((stop) => stop !== undefined);
    try {
      const response = await fetch(input, { ...init, signal: AbortSignal.any(stops) });
      const body = Buffer.from(await response.arrayBuffer());
      last = () => exchangeOf(method, pathname + search, init.body, response, body);
      const { status, statusText, headers } = response;
      return new Response(body.length === 0 ? null : body, { status, statusText, headers });
    } catch (error) {
      current?.throwIfAborted();
      const what = `a Lizard não respondeu a ${method} ${pathname}`;
      if (error instanceof DOMException) throw new Error(`${what}: o prazo venceu`);
      throw new Cut(`${what}: ${codeOf(error)}`);
    }
  };

  const watched = async (input: string | URL | Request, init: RequestInit = {}) => {
    // Asked again, it would create another.
    for (let left = isCreation(init.method, addressOf(input).pathname) ? 0 : 3; ; left -= 1) {
      current?.throwIfAborted();
      try {
        const response = await ask(input, init);
        if (response.status < 500 || left === 0) return response;
      } catch (error) {
        if (left === 0 || !(error instanceof Cut)) throw error;
      }
      await sleep(5000, undefined, { signal: current });
    }
  };
  globalThis.fetch = watched;
  // Only a function knows that `last` changed meanwhile.
  const takeLast = (): Exchange | undefined => last?.();

  return {
    /**
     * Keeps the last exchange of `work` if it is the one that the sample shows, also when the SDK made an error of it.
     * `edit` gives what goes in the place of the body.
     */
    recorded: async <Result>(
      name: string,
      work: () => Promise<Result>,
      shows = (status: number, _body: unknown): boolean => status < 300,
      edit = (body: unknown): unknown => body,
    ): Promise<Result> => {
      last = undefined;
      try {
        return await work();
      } finally {
        const exchange = takeLast();
        if (exchange !== undefined && shows(exchange.response.status, exchange.response.body))
          keepExchange(name, {
            ...exchange,
            response: { ...exchange.response, body: edit(exchange.response.body) },
          });
      }
    },

    /** What `work` asks goes on after a Ctrl+C. */
    uninterrupted: async <Result>(work: () => Promise<Result>): Promise<Result> => {
      current = undefined;
      try {
        return await work();
      } finally {
        current = interruption;
      }
    },

    close: (): void => {
      globalThis.fetch = fetch;
    },
  };
}

const addressOf = (input: string | URL | Request): URL =>
  new URL(input instanceof Request ? input.url : input);

/** The connection did not open, or fell. */
class Cut extends Error {}

/** Its answer says what to delete, so Ctrl+C still waits a little for it. */
const isCreation = (method: string | undefined, path: string): boolean =>
  method === "POST" && /\/(sandboxes|snapshot)$/.test(path);

function later(signal: AbortSignal | undefined, milliseconds: number): AbortSignal | undefined {
  if (signal === undefined) return undefined;
  const controller = new AbortController();
  signal.addEventListener("abort", () =>
    setTimeout(() => controller.abort(), milliseconds).unref(),
  );
  return controller.signal;
}

/** Only this of the cause: the rest can carry the headers, and the key with them. */
const codeOf = (error: unknown): string =>
  (Object(error) as { cause?: { code?: string } }).cause?.code ?? "a conexão caiu";

function exchangeOf(
  method: string,
  path: string,
  sent: unknown,
  { status, headers }: Response,
  body: Buffer,
): Exchange {
  const kept = ["content-type", "retry-after"].flatMap((name) => {
    const value = headers.get(name);
    return value === null ? [] : [[name, value] as const];
  });
  return {
    request: { method, path, ...(typeof sent === "string" ? { body: parse(sent) } : {}) },
    response: { status, headers: Object.fromEntries(kept), body: parse(body.toString()) },
  };
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // The content of a file, or an empty answer.
    return text;
  }
}
