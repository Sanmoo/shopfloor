import { type Fetch, request } from "./request.ts";

/** Calls GitHub with the credential being checked, and not with the login that `gh` has. */
export function callGithub(
  fetch: Fetch,
  credential: string,
  path: string,
  method: "GET" | "POST" = "GET",
): Promise<{ status: number; body: unknown }> {
  return request(fetch, `https://api.github.com${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${credential}`,
      "X-GitHub-Api-Version": "2026-03-10",
    },
  });
}
