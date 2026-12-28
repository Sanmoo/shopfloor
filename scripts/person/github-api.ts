import { type Answer, request } from "./request.ts";

/** Calls GitHub with the credential being checked, and not with the login that `gh` has. */
export function callGithub(
  credential: string,
  path: string,
  method = "GET",
  body?: object,
): Promise<Answer> {
  return request(`https://api.github.com${path}`, {
    method,
    body: body === undefined ? null : JSON.stringify(body),
    // The answer of a moved issue is the redirect itself.
    redirect: "manual",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${credential}`,
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2026-03-10",
    },
  });
}
