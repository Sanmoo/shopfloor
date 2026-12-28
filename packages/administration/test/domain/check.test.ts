import { expect, test } from "vitest";
import { checkConfiguration } from "../../src/adapters/configuration.ts";
import { futureCapabilities, manySlots, type Capabilities } from "../../src/domain/capabilities.ts";
import type { OwnCode } from "../../src/domain/check.ts";
import { changesBetween } from "../../src/domain/document.ts";
import { added, changed, complete, example } from "./example.ts";

/** `at`: the `path` of the only problem or, in `invalid-yaml`, its line. `says`: a part of the message. Without it, the path. */
type Example = {
  readonly text: string | Uint8Array;
  readonly at: string | number;
  readonly says?: string;
};

const provider = "sandboxProviders[0]";
const field = (from: string, to: string, at: string): Example => ({ text: changed(from, to), at });
const repository = (to: string) => field("acme/factory-definition", to, "definition.repository");
const branch = (to: string) => field("branch: main", `branch: ${to}`, "definition.branch");
const privateKey = (to: string) => field("github-app.pem", to, "githubApp.privateKey");
const region = (name: string) => changed("    key:", `    region: ${name}\n    key:`);
const more = (text: string): Example => ({ text: added(text), at: text.replace(/:.*/s, "") });

const secondProvider = (name: string, capacity: number) => `  - name: ${name}
    type: lizard
    capacity: ${capacity}
    key: other-key
    project: prj_456`;

const futureExamples = {
  simultaneousActivities: { ...more("simultaneousActivities: 2"), says: "0.3 — Processo do time" },
  "sum of `capacity` above 1": {
    ...field("capacity: 1", "capacity: 2", "sandboxProviders"),
    says: "0.4 — Lote autorizado",
  },
  "sandboxProviders[].type: daytona": {
    ...field("type: lizard", "type: daytona", `${provider}.type`),
    says: "`daytona` em `sandboxProviders[0].type`. Ele chega na etapa 0.4 — Lote autorizado",
  },
  "definition.apply: automatic": {
    ...field("explicit", "automatic", "definition.apply"),
    says: "0.6 — Instalação operável",
  },
  "sandboxProviders[].type: lambda": {
    ...field("type: lizard", "type: lambda", `${provider}.type`),
    says: "0.6 — Instalação operável",
  },
  retentionDays: { ...more("retentionDays: 30"), says: "0.6 — Instalação operável" },
  dashboard: { ...more("dashboard: { port: 8080 }"), says: "0.6 — Instalação operável" },
  alert: { ...more("alert: { url: x }"), says: "0.6 — Instalação operável" },
  lightSandboxes: { ...more("lightSandboxes: 2"), says: "0.7 — Triagem" },
  triageMinutesPerDay: { ...more("triageMinutesPerDay: 60"), says: "0.7 — Triagem" },
  trackers: { ...more("trackers: []"), says: "0.11 — Jira" },
} satisfies Record<keyof typeof futureCapabilities, Example>;

const examples = {
  "unsupported-version": [
    changed("version: 1", "version: 2").replace("branch: main", "branch: a b"),
    changed("version: 1\n", ""),
    "",
    "- version: 1",
  ].map((text) => ({ text, at: "version", says: "a versão 1 do `config.yaml`" })),
  "invalid-yaml": [
    { text: added("version: 1"), at: 15, says: "há uma chave repetida" },
    { text: changed("main", "&x main"), at: 4, says: "há uma âncora ou um alias" },
    { text: changed("main", "*x"), at: 4, says: "há uma âncora ou um alias" },
    { text: changed("main", "!!str main"), at: 4, says: "há uma tag" },
    { text: changed("definition:", "definition: &d"), at: 2, says: "há uma âncora ou um alias" },
    { text: changed("definition:", "definition: !!map"), at: 2, says: "há uma tag" },
    { text: added("---\nversion: 1"), at: 15, says: "há mais de um documento" },
    { text: added("1: x"), at: 15, says: "há uma chave que não é texto" },
    { text: added("piRetries: .nan"), at: 15, says: "há um número que não é finito" },
    { text: added("piRetries: .inf"), at: 15, says: "há um número que não é finito" },
    { text: Buffer.from(added("# não"), "latin1"), at: 15, says: "o texto não é UTF-8" },
    { text: changed("github-app.pem", "[marked"), at: 9, says: "a sintaxe está errada" },
  ],
  "belongs-to-definition": [
    more("profiles: []"),
    more("mcpServers: {}"),
    more("targets:"),
    more("targetDefaults: { sources: [] }"),
    more("sources: 1"),
    more("sourceDefaults: x"),
    more("triage: true"),
    more("retro: {}"),
  ],
  "capability-not-in-release": Object.values(futureExamples),
  "unknown-field": [
    more("pollingSecond: 60"),
    more("constructor: x"),
    field("  branch:", "  brunch: x\n  branch:", "definition.brunch"),
    field("    key:", "    zone: x\n    key:", `${provider}.zone`),
  ],
  "missing-field": [
    field("  privateKey: github-app.pem\n", "", "githubApp.privateKey"),
    field("github-app.pem", '""', "githubApp.privateKey"),
    repository(""),
    { text: example.replace(/definition:\n(  .*\n)+/, ""), at: "definition" },
    field("    project: prj_123\n", "", `${provider}.project`),
    field("    type: lizard\n", "", `${provider}.type`),
  ],
  "invalid-value": [
    more("pollingSeconds: 59"),
    more("pollingSeconds: 901"),
    more("piRetries: -1"),
    more("piRetries: 11"),
    more("simultaneousDelegations: 0"),
    more("simultaneousDelegations: 17"),
    field("123456", "0", "githubApp.id"),
    field("capacity: 1", "capacity: -1", `${provider}.capacity`),
    field("capacity: 1", "capacity: 1.5", `${provider}.capacity`),
    field("explicit", "[automatic]", "definition.apply"),
    repository("acme"),
    repository("acme/a/b"),
    repository("../definition"),
    repository("acme/.."),
    repository("https://github.com/acme/a"),
    ...["-x", "a..b", "a b", "/a", "a/", "a//b", "x.lock", "x.lock/a", ".x", "a/.x", "x."].map(
      branch,
    ),
    ...['"@"', '"a@{1}"', '"a~1"', '"a\\tb"'].map(branch),
    privateKey("../x"),
    privateKey(".x"),
    privateKey("credentials/x"),
    privateKey("a b"),
    privateKey("k".repeat(65)),
    // In two parts, because GitHub refuses a push with the beginning of a private key.
    privateKey(`|\n    -----BEGIN RSA ${"PRIVATE KEY"}-----\n    MIIE\n    -----END-----`),
    field("lizard-key", "k".repeat(65), `${provider}.key`),
    field("name: main", "name: Main", `${provider}.name`),
    field("name: main", `name: ${"m".repeat(64)}`, `${provider}.name`),
    field("type: lizard", "type: docker", `${provider}.type`),
    field("prj_123", "p".repeat(65), `${provider}.project`),
    field("    key:", "    size: nano\n    key:", `${provider}.size`),
    field("    key:", "    size:\n    key:", `${provider}.size`),
    ...["US", "u", "u".repeat(33), ""].map((name) => ({
      text: region(name),
      at: `${provider}.region`,
    })),
    { ...more("timeZone: Brasilia"), says: "`Brasilia` não é um fuso" },
    { ...more("timeZone: BRT"), says: "`BRT` não é um fuso" },
    { ...field("capacity: 1", "capacity: 0", "sandboxProviders"), says: "é zero" },
    {
      text: example.replace(/sandboxProviders:[^]*/, "sandboxProviders: []"),
      at: "sandboxProviders",
    },
    { text: example.replace(/sandboxProviders:[^]*/, "sandboxProviders: [x]"), at: provider },
    more("pollingSeconds:"),
    more("piRetries:"),
    more("simultaneousDelegations:"),
    more("timeZone:"),
  ],
  "duplicate-name": [
    { text: added(secondProvider("main", 0)), at: "sandboxProviders[1].name", says: "`main`" },
  ],
} satisfies Record<OwnCode, readonly Example[]>;

const problemsOf = (text: string | Uint8Array, capabilities?: Capabilities) =>
  checkConfiguration(Buffer.from(text), capabilities).problems;

test.each(
  Object.entries(examples).flatMap(([code, all]) =>
    all.map(({ text, at, says }: Example) => ({ code, at, text, says })),
  ),
)("$code, at $at", ({ code, at, text, says = `\`${at}\`` }) => {
  const place = typeof at === "number" ? { path: null, line: at } : { path: at, line: null };
  const message = expect.stringContaining(says) as string;
  // The words of `zod` are in English.
  const fix = expect.stringMatching(/^(?!.*expected)./) as string;
  expect(problemsOf(text)).toEqual([{ code, ...place, message, fix, affected: [] }]);
});

test.each([
  ["only what is required", example],
  ["every field", complete],
  ...[
    "pollingSeconds: 60",
    "pollingSeconds: 900",
    "piRetries: 0",
    "piRetries: 10",
    "simultaneousDelegations: 1",
    "simultaneousDelegations: 16",
    "timeZone: UTC",
    "timeZone: -03:00",
  ].map((text) => [text, added(text)]),
  ["githubApp.id 1", changed("123456", "1")],
  ["a local repository", changed("acme/factory-definition", "/srv/definition")],
  ["a branch in a folder", changed("branch: main", "branch: release/2027")],
  ["a reference with 64 characters", changed("github-app.pem", "k".repeat(64))],
  ["a name with 63 characters", changed("name: main", `name: ${"m".repeat(63)}`)],
  ["a region with 2 characters", region("us")],
  ["a region with 32 characters", region("u".repeat(32))],
  ["a second provider, with capacity zero", added(secondProvider("reserva", 0))],
])("accepted: %s", (_name, text) => {
  expect(problemsOf(text)).toEqual([]);
});

test.each([
  ["a number in quotes", changed("123456", '"123456"'), "o número do GitHub App, sem aspas."],
  ["a branch", changed("branch: main", "branch: 1.0"), "`main`, entre aspas, se só tiver números."],
  ["a project", changed("prj_123", "2027"), "na Lizard, entre aspas, se só tiver números."],
  ["a key", changed("lizard-key", "123456"), "caracteres, entre aspas, se só tiver números."],
  ["an open quote", changed("branch: main", 'branch: "main'), "as aspas abertas antes dela."],
])("the fix of a right value, written in the wrong way: %s", (_name, text, fix) => {
  expect(problemsOf(text)).toMatchObject([{ fix: expect.stringContaining(fix) as string }]);
});

test("a capability without its row is up to the schema", () => {
  const { [manySlots]: _slots, dashboard: _dashboard, ...rest } = futureCapabilities;

  expect(problemsOf(changed("capacity: 1", "capacity: 2"), rest)).toEqual([]);
  expect(problemsOf(added("dashboard: 1"), rest)).toMatchObject([{ code: "unknown-field" }]);
});

test("two problems come together, in order of `path`", () => {
  expect(problemsOf(added("targets:\nretentionDays: 30"))).toMatchObject([
    { code: "capability-not-in-release", path: "retentionDays" },
    { code: "belongs-to-definition", path: "targets" },
  ]);
});

test("a field with a problem leaves out what depends on it", () => {
  const codes = (text: string) => problemsOf(text).map(({ code, path }) => [code, path]);

  // One more provider, whose capacity would make the sum 2.
  expect(codes(changed("capacity: 1", "capacity: -1") + secondProvider("reserva", 2))).toEqual([
    ["invalid-value", "sandboxProviders[0].capacity"],
  ]);
  expect(
    codes(
      changed(
        "    type: lizard\n    capacity: 1",
        "    type: daytona\n    capacity: 5\n    zone: x",
      ),
    ),
  ).toEqual([["capability-not-in-release", "sandboxProviders[0].type"]]);
});

const mark = "marked value!";
const long = "k".repeat(65);
const written = (field: string, value: string) =>
  complete.replace(new RegExp(`\\b${field}: .*`), `${field}: ${value}`);

test.each([
  ...`version repository branch apply id privateKey name type capacity key project region size
    pollingSeconds piRetries simultaneousDelegations`
    .split(/\s+/)
    .map((field) => ({ where: field, value: mark, text: written(field, mark) })),
  { where: "privateKey, with 65 characters", value: long, text: written("privateKey", long) },
  { where: "key, with 65 characters", value: long, text: written("key", long) },
  { where: "an unknown key", value: mark, text: added(`token: [${mark}]`) },
  { where: "a key of the Definition", value: mark, text: added(`targets: ${mark}`) },
  { where: "a future capability", value: mark, text: added(`dashboard: { url: ${mark} }`) },
  { where: "a broken line", value: mark, text: added(`token: "${mark}`) },
])("a value that was refused is shown nowhere: $where", ({ value, text }) => {
  const { problems, document, refused } = checkConfiguration(Buffer.from(text));

  expect(problems).toHaveLength(1);
  expect(JSON.stringify(problems)).not.toContain(value);
  expect(JSON.stringify(changesBetween(null, document, refused))).not.toContain(value);
});

test("a time zone that was refused is not in the changes", () => {
  const text = written("timeZone", "Brasilia");
  const { document, refused } = checkConfiguration(Buffer.from(text));

  expect(JSON.stringify(changesBetween(null, document, refused))).not.toContain("Brasilia");
});
