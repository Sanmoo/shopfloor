export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** The status and the JSON of the answer. An answer that is not JSON has no body. */
export async function request(
  fetch: Fetch,
  url: string,
  init: RequestInit,
): Promise<{ status: number; body: unknown }> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
    text = await response.text();
  } catch {
    // The cause can carry the headers of the request, and the credential with them.
    throw new Error(`não consegui falar com ${new URL(url).host}`);
  }
  return { status: response.status, body: parse(text) };
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // An error page of a proxy, for example. The status, which every caller shows, is what counts.
    return undefined;
  }
}
