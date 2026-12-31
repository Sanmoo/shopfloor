import {
  definitionContentStandIn,
  sampleDefinition,
} from "@factory/definition/api-test/definition-content";
import type { Finding, Target } from "@factory/definition/api/types";
import { declarationCheckStandIn } from "@factory/resources/api-test/declaration-check";
import { expect, test } from "vitest";
import { createCandidateValidation } from "../../src/application/candidate-validation.ts";
import type { FolderRead } from "../../src/application/ports.ts";
import { type CandidateState, candidateTargetsIn } from "../doubles/candidate-targets.ts";
import { definitionFilesInMemory } from "../doubles/files.ts";

const version = `acme/factory-definition@${"2".repeat(40)}` as const;
const shop = sampleDefinition().targets["shop"]!;
const ofDefinition: Partial<Target> = { environment: { from: "definition", name: "node" } };

const filesOf = (...paths: string[]): FolderRead => ({
  kind: "read",
  files: paths.map((path) => ({ path, content: new Uint8Array(1), executable: false })),
});
const good = filesOf("Dockerfile");
const onlyNames: FolderRead = {
  kind: "too-many",
  files: [{ path: "Dockerfile", content: new Uint8Array(), executable: false }],
};
const write = { contents: "write", pull_requests: "write" };

type Case = Partial<CandidateState> & {
  /** What each one has that is not as in `shop`, of `acme/shop`. */
  targets?: Record<string, Partial<Target>>;
  /** What the Definition has in `environments/node`. null: its copy is damaged. */
  node?: Record<string, string> | null;
  isDamaged?: boolean;
};

/** Without anything said, `acme/shop` serves. */
async function validate({
  targets = { shop: {} },
  permissions = write,
  repositories = { "acme/shop": { branches: { main: good } } },
  node = { Dockerfile: "FROM node" },
  isDamaged = false,
}: Case) {
  const definitionContent = definitionContentStandIn();
  const wanted = Object.entries(targets).map(([name, one]) => [name, { ...shop, ...one }]);
  definitionContent.keep(sampleDefinition({ version, targets: Object.fromEntries(wanted) }));
  if (isDamaged) definitionContent.damage(version);
  const kept = node ? [[`${version}/environments/node`, node] as const] : [];
  const validation = createCandidateValidation({
    withDeadline: async (_, work) => await work(AbortSignal.any([])),
    definitionContent,
    targets: candidateTargetsIn({ permissions, repositories }),
    definitionFiles: definitionFilesInMemory(new Map(kept)),
    declarationCheck: declarationCheckStandIn(),
  });
  return await validation.validate({
    candidate: version,
    offer: { profiles: {}, queues: {} },
    deadlineAt: "2026-12-26T10:01:50.000Z",
  });
}

const errorIn = (field: string, message: string, fix: string): Finding => ({
  severity: "error",
  code: field === "environment" ? "environment-invalid" : "target-not-usable",
  path: `targets.shop.${field}`,
  message,
  fix,
  affected: [],
});
const unread = (
  message: string,
  fix: string,
  path: string | null = "targets.shop.repository",
): Finding => ({
  severity: "inconclusive",
  code: "not-read",
  path,
  message,
  fix,
  affected: [],
});

const notFound = errorIn(
  "repository",
  "A Factory não acha o repositório `acme/shop`.",
  "Confira o nome no alvo `shop` e instale o GitHub App nele.",
);
const archived = errorIn(
  "repository",
  "O repositório `acme/shop` está arquivado.",
  "Desarquive-o, ou retire o alvo `shop`.",
);
const lacking = (names: string) =>
  errorIn(
    "repository",
    `O GitHub App não pode escrever em \`acme/shop\`: falta ${names}, de escrita.`,
    "Dê a permissão ao App e aceite-a na instalação dele.",
  );
const noWorkflows = errorIn(
  "changesWorkflows",
  "O GitHub App não pode alterar `.github/workflows/` em `acme/shop`: falta `Workflows`, de escrita.",
  "Dê a permissão ao App e aceite-a na instalação dele, ou desligue `changesWorkflows` no alvo `shop`.",
);
const noBranch = errorIn(
  "base",
  "A branch `main` não existe em `acme/shop`.",
  "Crie a branch, ou corrija `base` no alvo `shop`.",
);
const noApp = errorIn(
  "repository",
  "O GitHub App não está instalado em `acme/shop`, que é público: a Factory o lê, mas não pode escrever nele.",
  "Instale o GitHub App nele, ou corrija o nome no alvo `shop`.",
);
const noDeclaration = errorIn(
  "environment",
  "A Declaração de ambiente não existe em `.factory/`.",
  "Crie a pasta com um `Dockerfile`, ou troque `environment` no alvo `shop`.",
);
const invalid = (message: string, folder = ".factory/") =>
  errorIn(
    "environment",
    message,
    `Corrija os arquivos em \`${folder}\`, o ambiente do alvo \`shop\`.`,
  );
const silent = unread(
  "Não foi possível ler `acme/shop`: o GitHub não respondeu a tempo.",
  "Tente de novo.",
);
const copyDamaged = unread(
  "A cópia guardada desta Definição não pode ser lida.",
  "Confira de novo.",
  null,
);

const having = (read: FolderRead) => ({ "acme/shop": { branches: { main: read } } });
const noMain = { "acme/shop": { branches: { trunk: good } } };
const unanswered = { "acme/shop": { kind: "silent" } } as const;

test.each<[string, Case, Finding[]]>([
  ["a target that serves", {}, []],
  [
    "an App that manages what it should only write",
    { permissions: { ...write, contents: "admin" } },
    [],
  ],
  [
    "an App that may change the workflows of a target that asks for it",
    {
      targets: { shop: { changesWorkflows: true } },
      permissions: { ...write, workflows: "write" },
    },
    [],
  ],
  ["the environment in the Definition", { targets: { shop: ofDefinition } }, []],
  [
    "the environment in the Definition, and a target without one",
    { targets: { shop: ofDefinition }, repositories: having({ kind: "missing" }) },
    [],
  ],
  ["no repository", { repositories: {} }, [notFound]],
  [
    "an archived one, whose files are read too",
    {
      repositories: {
        "acme/shop": { isArchived: true, branches: { main: { kind: "missing" } } },
      },
    },
    [archived, noDeclaration],
  ],
  [
    "an App that only reads the code",
    { permissions: { ...write, contents: "read" }, repositories: noMain },
    [lacking("`Contents`"), noBranch],
  ],
  [
    "an App without pull requests",
    { permissions: { contents: "write" } },
    [lacking("`Pull requests`")],
  ],
  [
    "an App that does not see the branches, and so nobody says that one is missing",
    { permissions: { metadata: "read" }, repositories: noMain },
    [lacking("`Contents` e `Pull requests`")],
  ],
  [
    "an App that may not change them",
    { targets: { shop: { changesWorkflows: true } } },
    [noWorkflows],
  ],
  [
    "a public one without the App, whose files are read too",
    { repositories: { "acme/shop": { hasApp: false, branches: { main: { kind: "missing" } } } } },
    [noApp, noDeclaration],
  ],
  [
    "no branch, in a public one that nobody knows if it has the App",
    { repositories: { "acme/shop": { hasApp: { kind: "silent" }, branches: {} } } },
    [noBranch, silent],
  ],
  ["no branch", { repositories: noMain }, [noBranch]],
  ["no Declaration", { repositories: having({ kind: "missing" }) }, [noDeclaration]],
  [
    "a Declaration with two problems",
    { repositories: having(filesOf("a b")) },
    [invalid("bad-path: a b"), invalid("no-dockerfile: Dockerfile")],
  ],
  [
    "a folder that nobody lists",
    { repositories: having({ kind: "too-large" }) },
    [invalid("A pasta tem arquivos demais.")],
  ],
  [
    "a folder whose contents nobody brought, also when its names serve",
    { repositories: having(onlyNames) },
    [invalid("A pasta tem arquivos demais.")],
  ],
  [
    "a Declaration of the Definition that does not serve, in a repository that does not exist",
    { targets: { shop: ofDefinition }, repositories: {}, node: { "setup.sh": "ls" } },
    [notFound, invalid("no-dockerfile: Dockerfile", "environments/node/")],
  ],
  [
    "an error of the App is sure, also when GitHub does not say anything of the repository",
    { permissions: { contents: "write" }, repositories: unanswered },
    [lacking("`Pull requests`"), silent],
  ],
])("%s", async (_, given, findings) => {
  const kind = findings.length === 0 ? "compatible" : "incompatible";
  expect(await validate(given)).toEqual({ kind, findings });
});

const limited = { kind: "limited", retryAt: "2026-12-26T10:07:00.000Z" } as const;
const refused = { kind: "refused", reason: "O GitHub App 1 não está instalado." } as const;
test.each<[string, Case, unknown[]]>([
  ["GitHub in silence", { permissions: null, repositories: unanswered }, [silent]],
  [
    "silence only in where the App is",
    { repositories: { "acme/shop": { hasApp: { kind: "silent" }, branches: { main: good } } } },
    [silent],
  ],
  ["silence only in the files", { repositories: having({ kind: "silent" }) }, [silent]],
  [
    "the limit of GitHub",
    { permissions: null, repositories: { "acme/shop": limited } },
    [
      unread(
        "Não foi possível ler `acme/shop`: o GitHub limitou as chamadas até 2026-12-26 10:07 UTC.",
        "Tente de novo depois dessa hora.",
      ),
    ],
  ],
  [
    "something to correct first",
    { permissions: null, repositories: { "acme/shop": refused } },
    [
      unread(
        "Não foi possível ler `acme/shop`. O GitHub App 1 não está instalado.",
        "Corrija o que a mensagem aponta, se for o caso, e tente de novo.",
      ),
    ],
  ],
  ["a damaged copy of the Definition", { isDamaged: true }, [copyDamaged]],
  [
    "a copy that is damaged only in the environment of two targets",
    { targets: { shop: ofDefinition, other: ofDefinition }, node: null },
    [copyDamaged],
  ],
])("what nobody read is not an error: %s", async (_, given, findings) => {
  expect(await validate(given)).toEqual({ kind: "inconclusive", findings });
});

test("an error in one target and silence in another are both said, and refuse the Definition", async () => {
  const targets = { shop: {}, api: { repository: "acme/api" }, web: { repository: "acme/web" } };
  const repositories = {
    "acme/shop": { branches: {} },
    "acme/api": { kind: "silent" },
    "acme/web": { branches: { main: good } },
  } as const;
  expect(await validate({ targets, repositories })).toEqual({
    kind: "incompatible",
    findings: [
      noBranch,
      {
        ...silent,
        path: "targets.api.repository",
        message: "Não foi possível ler `acme/api`: o GitHub não respondeu a tempo.",
      },
    ],
  });
});
