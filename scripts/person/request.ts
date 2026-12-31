import { patience } from "./program.ts";

export interface Answer {
  readonly status: number;
  readonly headers: Headers;
  /** Missing when it is not JSON. */
  readonly body: unknown;
}

export async function request(url: string, init: RequestInit): Promise<Answer> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(patience) });
    text = await response.text();
  } catch {
    // The cause can carry the headers of the request, and the credential with them.
    throw new Error(`não consegui falar com ${new URL(url).host}`);
  }
  return { status: response.status, headers: response.headers, body: parse(text) };
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // An error page of a proxy, for example. The status, which every caller shows, is what counts.
    return undefined;
  }
}
