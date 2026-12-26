import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fakeFetch } from "../fake-fetch.ts";
import { fakeMachine, threeRepositories } from "../fake-machine.ts";
import { fakeTerminal } from "../fake-terminal.ts";
import type { Fetch } from "../request.ts";
import { personToken } from "./person-token.ts";

const token = "github_pat_segredo";
const withOthers = {
  "a-public-one": "PUBLIC",
  ...threeRepositories,
  "a-private-one": "PRIVATE",
} as const;

/** A GitHub where the token reads these repositories, and gets 404 for the others. */
function github(...readable: readonly string[]): Fetch & { asked: string[] } {
  const asked: string[] = [];
  const fetch = fakeFetch(({ url, headers }) => {
    if (headers.get("Authorization") !== `Bearer ${token}`) return [401, {}];
    const name = url.replace("https://api.github.com/repos/Sanmoo/", "");
    asked.push(name);
    return readable.includes(name) ? [200, { name }] : [404, { message: "Not Found" }];
  });
  return Object.assign(fetch, { asked });
}

const privateOnes = ["shopfloor-acceptance-definition", "shopfloor-proofs"];

await test("a token that reads the two private repositories and not another is stored", async (t) => {
  const machine = fakeMachine(t, { repositories: withOthers });
  const terminal = fakeTerminal(token);
  const api = github(...privateOnes);
  await personToken(terminal, api).run();
  assert.deepEqual(api.asked, [...privateOnes, "a-private-one"]);
  assert.equal(readFileSync(join(machine.copies, "ACCEPTANCE_PERSON_TOKEN"), "utf8"), token);
  assert.doesNotMatch(terminal.shown.join("\n"), /segredo/);
});

await test("the token page asks for one year and for the three permissions", async (t) => {
  fakeMachine(t, { repositories: withOthers });
  const terminal = fakeTerminal(token);
  await personToken(terminal, github(...privateOnes)).run();
  const page = new URL(terminal.opened[0] ?? "");
  assert.equal(
    page.origin + page.pathname,
    "https://github.com/settings/personal-access-tokens/new",
  );
  assert.deepEqual(Object.fromEntries(page.searchParams), {
    name: "shopfloor-acceptance",
    target_name: "Sanmoo",
    expires_in: "365",
    contents: "write",
    issues: "write",
    pull_requests: "write",
  });
});

for (const [why, value, readable, message] of [
  ["reaches another private repository", token, [...privateOnes, "a-private-one"], /a-private-one/],
  ["does not read one of the two", token, ["shopfloor-proofs"], /shopfloor-acceptance-definition/],
  ["is a classic one", "ghp_segredo", privateOnes, /github_pat_/],
] as const) {
  await test(`a token that ${why} is refused and stored nowhere`, async (t) => {
    const machine = fakeMachine(t, { repositories: withOthers });
    await assert.rejects(personToken(fakeTerminal(value), github(...readable)).run(), message);
    assert.equal(
      machine.ghCalls().some(({ args }) => args[1] === "set"),
      false,
    );
    assert.equal(existsSync(machine.copies), false);
  });
}

await test("without another private repository, the person checks the page and the token is stored", async (t) => {
  const machine = fakeMachine(t, {
    repositories: { ...threeRepositories, "a-public-one": "PUBLIC" },
  });
  const terminal = fakeTerminal(token, "");
  await personToken(terminal, github(...privateOnes)).run();
  assert.match(terminal.shown.join("\n"), /alcance do token não foi conferido/);
  assert.equal(terminal.opened.at(-1), "https://github.com/settings/personal-access-tokens");
  assert.match(terminal.shown.join("\n"), /Não confirmado na documentação: o endereço que abri/);
  assert.equal(existsSync(join(machine.copies, "ACCEPTANCE_PERSON_TOKEN")), true);
});
