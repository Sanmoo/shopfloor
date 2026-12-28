import { rename, rm, symlink } from "node:fs/promises";
import { once } from "@factory/shared/receipts";
import {
  configurationApplicationContractTests,
  configurationApplicationStandIn,
} from "../../api-test/configuration-application.ts";
import { added, example } from "../domain/example.ts";
import { administrationFor } from "./administration.ts";

const problem = (code: string, path: string | null, message: string, fix: string) => ({
  code,
  path,
  line: null,
  message,
  fix,
  affected: [],
});
const ofFile = [
  problem(
    "capability-not-in-release",
    "retentionDays",
    "Esta Release ainda não tem `retentionDays`. A chave chega na etapa 0.6 — Instalação operável.",
    "Retire a chave.",
  ),
  problem(
    "belongs-to-definition",
    "targets",
    "`targets` é da Definição, e não da Configuração.",
    "Leve a chave para o `factory.yaml` do repositório da Definição.",
  ),
];
const ofDefinition = problem("reserved-credential", null, "D1 cita `lizard-key`.", "Use outra.");
const ofResources = problem(
  "sandbox-provider-in-use",
  "sandboxProviders[0]",
  "W1 o usa.",
  "Espere.",
);
const inconclusive = problem(
  "validation-inconclusive",
  null,
  "Não foi possível confirmar a mudança: a cópia de D1 não pode ser lida.",
  "Resolva a causa e aplique de novo.",
);

const firstChanges = [
  ["definition.apply", "explicit"],
  ["definition.branch", "main"],
  ["definition.repository", "acme/factory-definition"],
  ["githubApp.id", "123456"],
  ["githubApp.privateKey", "github-app.pem"],
  ["sandboxProviders[0].capacity", "1"],
  ["sandboxProviders[0].key", "lizard-key"],
  ["sandboxProviders[0].name", "main"],
  ["sandboxProviders[0].project", "prj_123"],
  ["sandboxProviders[0].type", "lizard"],
  ["version", "1"],
].map(([path = "", after = ""]) => ({ path, before: null, after }));

/** What `check` answers of each file that is not `new`. */
const answers = {
  comment: { kind: "nothing-to-apply" },
  wrong: { kind: "refused", problems: ofFile, changes: firstChanges },
  refused: {
    kind: "refused",
    problems: [ofResources, ofDefinition],
    // Without what the problem of Resources is about.
    changes: firstChanges.filter(({ path }) => !path.startsWith("sandboxProviders[0]")),
  },
  inconclusive: { kind: "refused", problems: [inconclusive], changes: firstChanges },
  missing: { kind: "unreadable", reason: "o arquivo não existe" },
  link: { kind: "unreadable", reason: "ele é um link" },
  large: { kind: "unreadable", reason: "ele tem mais de 64 KiB" },
} as const;

configurationApplicationContractTests("stand-in", async () => {
  const application = configurationApplicationStandIn();
  return {
    open: async () => application,
    async write(file) {
      application.file =
        file === "new" ? { kind: "acceptable", changes: firstChanges } : answers[file];
      return application.file;
    },
    validations: () => 0,
    revision: async () => application.revision,
    useElsewhere: async ({ id }) => void application.elsewhere.add(id),
  };
});

configurationApplicationContractTests("real", async (t) => {
  const { file: path, memory, validators, module, restart, write } = await administrationFor(t);
  const { definition, resources } = validators;
  let text = example;
  let written = 0;
  const files = {
    comment: () => write(`${text}# ours`),
    wrong: () => write(added("targets:\nretentionDays: 30")),
    async refused() {
      definition.answer = { kind: "incompatible", problems: [ofDefinition] };
      resources.answer = { kind: "incompatible", problems: [ofResources] };
      await write(example);
    },
    async inconclusive() {
      definition.answer = { kind: "inconclusive", reason: "a cópia de D1 não pode ser lida" };
      await write(example);
    },
    missing: () => rm(path, { force: true }),
    async link() {
      await write(example);
      await rename(path, `${path}.old`);
      await symlink(`${path}.old`, path);
    },
    large: () => write(`${example}#`.padEnd(64 * 1024 + 1, "x")),
  };
  return {
    open: async () => (await restart()).configurationApplication,
    async write(file) {
      if (file !== "new") {
        await files[file]();
        return answers[file];
      }
      const changes =
        written === 0 ? firstChanges : [{ path: "piRetries", before: null, after: `${written}` }];
      text = written === 0 ? example : added(`piRetries: ${written}`);
      written += 1;
      await write(text);
      return { kind: "acceptable", changes };
    },
    validations: () => definition.requests.length + resources.requests.length,
    revision: async () => (await module().configurationView.view()).revision?.number ?? 0,
    async useElsewhere({ id, author }) {
      const db = memory.open();
      const receipt = { id, at: "2026-12-24T09:00:00.000Z", author, act: "stop", input: {} };
      db.transaction((tx) => once(tx, receipt, () => ({ kind: "stopping" })));
      db.close();
    },
  };
});
