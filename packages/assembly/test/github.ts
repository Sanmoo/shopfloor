/** The branches of each repository. All of them are private and have the App. */
const branches: Readonly<Record<string, readonly string[]>> = {
  "acme/shop": ["main"],
  "acme/site": ["main"],
};
const access = {
  token: "gh" + "s_" + "x".repeat(36),
  expires_at: "2100-01-01T00:00:00Z",
  permissions: { contents: "write", pull_requests: "write" },
};

function repositoriesIn(query: string) {
  const asked = /(r\d+): repository\(owner: "(.+?)", name: "(.+?)"\).+?"refs\/heads\/(.+?)"/g;
  const found = [...query.matchAll(asked)].map(([, alias, owner, name, branch]) => {
    const nameWithOwner = `${owner}/${name}`;
    const existing = branches[nameWithOwner];
    const ref = existing?.includes(branch!) ? { id: "a ref" } : null;
    const repository = { databaseId: 777, nameWithOwner, isArchived: false, isPrivate: true, ref };
    return [alias, existing ? repository : null] as const;
  });
  return Object.fromEntries(found);
}

/** GitHub, in the place of `fetch`, for who checks the targets of a Definition. Engineering proves its query with the schema, which
 *  takes too long to load in each process. */
export async function send(url: string, init: RequestInit): Promise<Response> {
  const { pathname } = new URL(url);
  if (pathname === "/app/installations") return Response.json([{ id: 1, suspended_at: null }]);
  if (pathname === "/app/installations/1/access_tokens") return Response.json(access);
  const { query } = JSON.parse(init.body as string) as { query: string };
  return Response.json({ data: repositoriesIn(query) });
}

/** For the `before` of a process. */
export const withGitHub = `
  import { send } from ${JSON.stringify(import.meta.url)};
  globalThis.fetch = send;
`;
