import type { Fetch } from "./request.ts";

/** A network with a single server, `answer`. A status and a body are enough for what the script reads. */
export function fakeFetch(
  answer: (request: Request) => readonly [status: number, body: unknown],
): Fetch {
  return (url, init) => {
    const [status, body] = answer(new Request(url, init));
    return Promise.resolve(Response.json(body, { status }));
  };
}
