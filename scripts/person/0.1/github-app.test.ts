import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fakeFetch } from "../fake-fetch.ts";
import { type FakeMachine, fakeMachine } from "../fake-machine.ts";
import { fakeTerminal } from "../fake-terminal.ts";
import type { Fetch } from "../request.ts";
import { githubApp } from "./github-app.ts";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
// GitHub gives the key in this format.
const pem = privateKey.export({ type: "pkcs1", format: "pem" });
const keyLine = pem.split("\n")[1] ?? "";

const exactPermissions = {
  metadata: "read",
  contents: "write",
  issues: "write",
  pull_requests: "write",
};
const exactRepositories = [
  "shopfloor-acceptance",
  "shopfloor-acceptance-definition",
  "shopfloor-proofs",
];

interface FakeApp {
  permissions?: Record<string, string>;
  installations?: readonly object[];
  repositories?: readonly string[];
}

const installation = {
  id: 7,
  repository_selection: "selected",
  permissions: exactPermissions,
};

/** With a fraction of a second, which the token cannot have. */
const now = () => 1_800_000_000_700;

/** Whether the JWT is signed by the key of App 42 and has the validity counted from `now`. */
function isFromTheApp(authorization: string | null): boolean {
  const [header = "", claims = "", signature = ""] = (authorization ?? "")
    .replace("Bearer ", "")
    .split(".");
  const signed = verify(
    "RSA-SHA256",
    Buffer.from(`${header}.${claims}`),
    publicKey,
    Buffer.from(signature, "base64url"),
  );
  if (!signed) return false;
  const { iss, iat, exp } = JSON.parse(Buffer.from(claims, "base64url").toString()) as {
    iss: string;
    iat: number;
    exp: number;
  };
  return iss === "42" && iat === 1_800_000_000 - 60 && exp === 1_800_000_000 + 300;
}

function github({
  permissions = exactPermissions,
  installations = [installation],
  repositories = exactRepositories,
}: FakeApp = {}): Fetch {
  return fakeFetch(({ method, url, headers }) => {
    const call = `${method} ${url.replace("https://api.github.com", "")}`;
    const authorization = headers.get("Authorization");
    if (call === "GET /installation/repositories?per_page=100")
      return authorization === "Bearer ghs_instalacao"
        ? [
            200,
            {
              total_count: repositories.length,
              repositories: repositories.map((name) => ({ full_name: `Sanmoo/${name}` })),
            },
          ]
        : [401, {}];
    if (!isFromTheApp(authorization)) return [401, { message: "Bad credentials" }];
    if (call === "GET /app") return [200, { id: 42, slug: "app", permissions }];
    if (call === "GET /app/installations") return [200, installations];
    if (call === "POST /app/installations/7/access_tokens")
      return [201, { token: "ghs_instalacao" }];
    return [404, {}];
  });
}

function downloadKey({ home }: FakeMachine, content = pem): string {
  const path = join(home, "app.private-key.pem");
  writeFileSync(path, content);
  return path;
}

await test("a checked App is stored, and the downloaded key is deleted after a yes", async (t) => {
  const machine = fakeMachine(t);
  const path = downloadKey(machine);
  const terminal = fakeTerminal("42", "~/app.private-key.pem", "", "s");
  await githubApp(terminal, github(), now).run();

  assert.deepEqual(
    machine.ghCalls().map(({ args, stdin }) => [args[2], stdin]),
    [
      ["ACCEPTANCE_APP_ID", "42"],
      ["ACCEPTANCE_APP_PRIVATE_KEY", pem],
    ],
  );
  assert.equal(readFileSync(join(machine.copies, "ACCEPTANCE_APP_PRIVATE_KEY"), "utf8"), pem);
  assert.equal(existsSync(path), false);
  assert.ok(!terminal.shown.join("\n").includes(keyLine));
});

await test("the registration page asks for a private App, without webhook, and for no other permission", async (t) => {
  const machine = fakeMachine(t);
  downloadKey(machine);
  const terminal = fakeTerminal("42", "~/app.private-key.pem", "", "n");
  await githubApp(terminal, github(), now).run();
  const page = new URL(terminal.opened[0] ?? "");
  assert.equal(page.origin + page.pathname, "https://github.com/settings/apps/new");
  assert.deepEqual(Object.fromEntries(page.searchParams), {
    name: "shopfloor-acceptance-sanmoo",
    url: "https://github.com/Sanmoo/shopfloor",
    public: "false",
    webhook_active: "false",
    ...exactPermissions,
  });
});

await test("the person already knows of the file when they are asked, and may leave there", async (t) => {
  const machine = fakeMachine(t);
  const path = downloadKey(machine);
  const terminal = fakeTerminal("42", path, "");
  await assert.rejects(githubApp(terminal, github(), now).run(), /no answer left for: Apagar/);
  assert.match(terminal.shown.at(-2) ?? "", /precisa ser apagado/);
  assert.ok(terminal.shown.at(-2)?.includes(path));
});

await test("without a yes the downloaded key stays, and the person learns it", async (t) => {
  const machine = fakeMachine(t);
  const path = downloadKey(machine);
  const terminal = fakeTerminal("42", path, "", "n");
  await githubApp(terminal, github(), now).run();
  assert.equal(existsSync(path), true);
  assert.match(terminal.shown.at(-1) ?? "", /continua em/);
});

for (const [why, app, message] of [
  [
    "a permission more",
    { permissions: { ...exactPermissions, workflows: "write" } },
    /workflows: write/,
  ],
  ["a weaker permission", { permissions: { ...exactPermissions, issues: "read" } }, /issues: read/],
  [
    "an installation that still has other permissions",
    { installations: [{ ...installation, permissions: { metadata: "read" } }] },
    /da instalação/,
  ],
  ["no installation", { installations: [] }, /0 instalações/],
  ["two installations", { installations: [installation, installation] }, /2 instalações/],
  [
    "all the repositories of the account",
    { installations: [{ ...installation, repository_selection: "all" }] },
    /todos os repositórios/,
  ],
  ["a repository more", { repositories: [...exactRepositories, "home"] }, /Sanmoo\/home/],
  ["a repository less", { repositories: exactRepositories.slice(1) }, /exatamente/],
] as const) {
  await test(`${why} is refused: nothing is stored and the key file stays`, async (t) => {
    const machine = fakeMachine(t);
    const path = downloadKey(machine);
    await assert.rejects(
      githubApp(fakeTerminal("42", path, ""), github(app as FakeApp), now).run(),
      message,
    );
    assert.deepEqual(machine.ghCalls(), []);
    assert.equal(existsSync(machine.copies), false);
    assert.equal(existsSync(path), true);
  });
}

await test("the key of another App, a file that is not a key and a missing file are refused", async (t) => {
  const machine = fakeMachine(t);
  const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const run = (path: string): Promise<void> =>
    githubApp(fakeTerminal("42", path), github(), now).run();
  const otherKey = downloadKey(machine, other.export({ type: "pkcs1", format: "pem" }));
  await assert.rejects(
    githubApp(fakeTerminal("42", otherKey, ""), github(), now).run(),
    /GET \/app respondeu 401/,
  );
  await assert.rejects(run(downloadKey(machine, "segredo")), /não é uma chave privada.*: ERR_/);
  await assert.rejects(run("/nada.pem"), /não consegui ler \/nada\.pem: ENOENT$/);
  await assert.rejects(run(machine.home), /não consegui ler .*: EISDIR$/);
  await assert.rejects(
    githubApp(fakeTerminal("Iv23abc"), github(), now).run(),
    /só tem algarismos/,
  );
  assert.deepEqual(machine.ghCalls(), []);
});

await test("the App waits for the three repositories", async (t) => {
  fakeMachine(t, {
    repositories: { "shopfloor-acceptance": "PUBLIC", "shopfloor-proofs": "PRIVATE" },
  });
  assert.deepEqual(await githubApp(fakeTerminal(), github()).missing(), [
    "o repositório Sanmoo/shopfloor-acceptance-definition",
  ]);
});
