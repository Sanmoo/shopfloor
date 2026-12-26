export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** The status and the JSON of the answer. An answer that is not JSON has no body. */
export async function request(
  fetch: Fetch,
  url: string,
  init: RequestInit,
): Promise<{ status: number; body: unknown }> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  } catch {
    // The cause can carry the headers of the request, and the credential with them.
    throw new Error(`não consegui falar com ${new URL(url).host}`);
  }
  const body: unknown = await response.json().catch(() => undefined);
  return { status: response.status, body };
}
