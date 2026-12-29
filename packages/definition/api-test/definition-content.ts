import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { DefinitionContent } from "../src/api/definition-content.ts";
import type { Definition, DefinitionVersion, Named } from "../src/api/types.ts";

/** A complete Definition: exactly what the module reads from its own example files. */
export function sampleDefinition(change: Partial<Definition> = {}): Definition {
  const target = {
    base: "main",
    implementation: "standard",
    branchPrefix: "factory/",
    openPullRequestAs: "draft",
    changesWorkflows: false,
  } as const;
  const source = { tracker: "github", admissionLabel: "ready-for-agent" } as const;
  return {
    version: `acme/factory-definition@${"1".repeat(40)}`,
    mcpServers: { logs: { url: "https://mcp.logs.example/mcp", credential: "logs-mcp" } },
    targets: {
      shop: {
        ...target,
        repository: "acme/shop",
        environment: { from: "target" },
        allowedDestinations: null,
      },
      api: {
        ...target,
        repository: "acme/api",
        environment: { from: "definition", name: "api" },
        allowedDestinations: ["claude-bridge", "mcp:logs"],
      },
    },
    sources: {
      "shop-issues": { ...source, target: "shop" },
      "api-issues": { ...source, target: "api" },
    },
    agents: {
      builder: {
        description: "Implementa o Ticket.",
        skills: ["tdd"],
        tools: ["read", "bash", "edit", "write", "readTracker", "requestPreservation"],
        mcp: { logs: ["search_logs"] },
        delegates: ["spec-reviewer"],
        systemPrompt: null,
      },
      "spec-reviewer": {
        description: "Confere a Mudança contra o Ticket.",
        skills: [],
        tools: ["read", "bash", "readTracker"],
        mcp: {},
        delegates: [],
        systemPrompt: null,
      },
    },
    processes: {
      standard: {
        description: "Uma atividade, com a revisão feita pelo próprio agente.",
        limits: { minutes: 180, costMicroUsd: 20_000_000 },
        entries: {
          implement: [
            {
              kind: "agent",
              name: "build",
              agent: "builder",
              prompt: "build",
              sandbox: "heavy",
              modifiesChange: true,
              limits: { attempts: 3, minutes: 90, costMicroUsd: 12_500_000 },
              result: {
                title: { type: "text", maxLength: 256, presence: "noPullRequest" },
                body: { type: "text", maxLength: 20_000, presence: "noPullRequest" },
                justification: { type: "text", maxLength: 4_000, presence: "noNewVersion" },
                alerts: { type: "alerts", presence: "required" },
              },
            },
            {
              kind: "choose",
              name: "has-change",
              cases: [
                {
                  when: {
                    kind: "is",
                    value: { from: "change", step: "build", fact: "exists" },
                    expected: false,
                  },
                  steps: [
                    {
                      kind: "end",
                      name: "nothing-to-change",
                      outcome: "needsIntervention",
                      show: [
                        {
                          title: "Por que nada mudou",
                          value: { from: "result", step: "build", field: "justification" },
                        },
                      ],
                    },
                  ],
                },
              ],
              otherwise: { steps: [] },
            },
            {
              kind: "publish",
              title: { from: "result", step: "build", field: "title" },
              body: { from: "result", step: "build", field: "body" },
              show: [{ title: null, value: { from: "result", step: "build", field: "alerts" } }],
              limits: { attempts: 3 },
            },
            { kind: "end", name: "published", outcome: "complete", show: [] },
          ],
        },
      },
    },
    prompts: { build: "Implemente o Ticket.\n" },
    ...change,
  };
}

export type SampleFile = { readonly content: string; readonly isExecutable?: true };

/** The files of the skills and of the environments of `sampleDefinition()`, by the path. */
export const sampleFiles: Named<SampleFile> = {
  "skills/tdd/SKILL.md": {
    content: "---\nname: tdd\ndescription: Escreve o teste antes.\n---\n\nEscreva o teste antes.\n",
  },
  "skills/tdd/scripts/run.sh": { content: "npm test\n", isExecutable: true },
  "environments/api/Dockerfile": { content: "FROM debian:13\n" },
};

export type DefinitionContentSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<DefinitionContent>;
  /** Keeps a candidate, with the files of the sample. Only its version and its prompts are not the ones of the sample. */
  keep: (definition: Definition) => Promise<unknown>;
  /** Makes a kept version the applied one. */
  apply: (version: DefinitionVersion) => Promise<unknown>;
  /** Changes one byte of the kept copy of a file. */
  damage: (version: DefinitionVersion, path: string) => Promise<unknown>;
  repair: (version: DefinitionVersion) => Promise<unknown>;
  /** An empty folder. */
  into: string;
};

const first = sampleDefinition();
const second = sampleDefinition({
  version: `acme/factory-definition@${"2".repeat(40)}`,
  prompts: { build: "Implemente o Ticket, com testes.\n" },
});
const skill = "skills/tdd";

async function keepBoth({ keep, apply }: DefinitionContentSetup): Promise<void> {
  await keep(first);
  await keep(second);
  await apply(first.version);
}

/** The files of the folder, with the mode of each one. */
async function filesIn(folder: string) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map(async ({ parentPath, name }) => {
      const path = join(parentPath, name);
      const { mode } = await stat(path);
      return [
        path.slice(folder.length + 1),
        { content: await readFile(path, "utf8"), mode: mode & 0o777 },
      ];
    });
  return Object.fromEntries(await Promise.all(files)) as unknown;
}

const copiedSkill = {
  "SKILL.md": { content: sampleFiles[`${skill}/SKILL.md`]!.content, mode: 0o600 },
  "scripts/run.sh": { content: sampleFiles[`${skill}/scripts/run.sh`]!.content, mode: 0o700 },
};

export const definitionContentContractTests = contractTests<
  DefinitionContent,
  DefinitionContentSetup
>("definition-content", "provided", {
  applied: {
    applied: {
      "the last one, also after a restart": async (setup) => {
        const content = await setup.open();
        await keepBoth(setup);
        await setup.apply(second.version);
        const expected = { kind: "applied", version: second.version } as const;
        assert.deepEqual(await content.applied(), expected);
        const answer = await (await setup.open()).applied();
        assert.deepEqual(answer, expected);
        return answer;
      },
    },
    "nothing-applied": {
      "a new Installation, also with a candidate": async ({ open, keep }) => {
        const content = await open();
        assert.deepEqual(await content.applied(), { kind: "nothing-applied" });
        await keep(first);
        return await content.applied();
      },
      "a damaged copy, after a restart": async (setup) => {
        await setup.open();
        await keepBoth(setup);
        await setup.damage(first.version, "prompts/build.md");
        return await (await setup.open()).applied();
      },
    },
  },
  read: {
    read: {
      "every field, of a candidate that nobody applied": async ({ open, keep }) => {
        const content = await open();
        await keep(first);
        const answer = await content.read({ version: first.version });
        assert.deepEqual(answer, { kind: "read", definition: sampleDefinition() });
        return answer;
      },
      "the same after another one is applied, and after a restart": async (setup) => {
        const content = await setup.open();
        await keepBoth(setup);
        await setup.apply(second.version);
        const expected = { kind: "read", definition: first } as const;
        assert.deepEqual(await content.read({ version: first.version }), expected);
        const answer = await (await setup.open()).read({ version: first.version });
        assert.deepEqual(answer, expected);
        return answer;
      },
      "a repaired copy": async (setup) => {
        await setup.open();
        await keepBoth(setup);
        await setup.damage(first.version, "prompts/build.md");
        const content = await setup.open();
        const damaged = await content.read({ version: first.version });
        assert.deepEqual(damaged, { kind: "unreadable" });
        await setup.repair(first.version);
        const answer = await content.read({ version: first.version });
        assert.deepEqual(answer, { kind: "read", definition: first });
        return answer;
      },
    },
    unreadable: {
      "a damaged copy, after a restart, and only that one": async (setup) => {
        await setup.open();
        await keepBoth(setup);
        await setup.damage(first.version, "prompts/build.md");
        const content = await setup.open();
        const other = await content.read({ version: second.version });
        assert.deepEqual(other, { kind: "read", definition: second });
        return await content.read({ version: first.version });
      },
    },
  },
  copyFolder: {
    copied: {
      "the files, with the modes, of a version that is not applied anymore": async (setup) => {
        const content = await setup.open();
        await keepBoth(setup);
        await setup.apply(second.version);
        const { into } = setup;
        const answer = await content.copyFolder({ version: first.version, folder: skill, into });
        assert.deepEqual(await filesIn(into), copiedSkill);
        return answer;
      },
    },
    unreadable: {
      "a damaged file, without a restart, and then nobody reads the version": async (setup) => {
        const content = await setup.open();
        await keepBoth(setup);
        await setup.damage(first.version, `${skill}/SKILL.md`);
        const { into } = setup;
        const answer = await content.copyFolder({ version: first.version, folder: skill, into });
        const { version } = first;
        assert.deepEqual(await content.applied(), { kind: "nothing-applied" });
        assert.deepEqual(await content.read({ version }), { kind: "unreadable" });
        const other = await content.copyFolder({ version, folder: "environments/api", into });
        assert.deepEqual(other, { kind: "unreadable" });
        return answer;
      },
    },
  },
});

/** `keep`: a Definition, with the files of its skills and environments. `damage`: from then on, its copy is unreadable. */
export function definitionContentStandIn(): DefinitionContent & {
  keep(definition: Definition, files?: Named<SampleFile>): void;
  apply(version: DefinitionVersion): void;
  damage(version: DefinitionVersion): void;
  repair(version: DefinitionVersion): void;
} {
  type Kept = { readonly definition: Definition; readonly files: Named<SampleFile> };
  const kept = new Map<DefinitionVersion, Kept>();
  const damaged = new Set<DefinitionVersion>();
  let applied: DefinitionVersion | null = null;

  function find(version: DefinitionVersion): Kept | undefined {
    const found = kept.get(version);
    if (found === undefined) throw new Error(`the test did not keep ${version}`);
    return damaged.has(version) ? undefined : found;
  }

  return {
    keep(definition, files = sampleFiles) {
      const { version } = definition;
      const candidate = { definition, files };
      if (!isDeepStrictEqual(kept.get(version) ?? candidate, candidate)) {
        throw new Error(`the test kept ${version} with another content`);
      }
      kept.set(version, candidate);
    },
    apply(version) {
      find(version);
      applied = version;
    },
    damage: (version) => void damaged.add(version),
    repair: (version) => void damaged.delete(version),
    async applied() {
      return applied && find(applied)
        ? { kind: "applied", version: applied }
        : { kind: "nothing-applied" };
    },
    async read({ version }) {
      const found = find(version);
      return found ? { kind: "read", definition: found.definition } : { kind: "unreadable" };
    },
    async copyFolder({ version, folder, into }) {
      const found = find(version);
      if (!found) return { kind: "unreadable" };
      const files = Object.entries(found.files).filter(([path]) => path.startsWith(`${folder}/`));
      if (files.length === 0) throw new Error(`${version} has no folder ${folder}`);
      for (const [path, { content, isExecutable }] of files) {
        const copy = join(into, path.slice(folder.length));
        await mkdir(dirname(copy), { recursive: true });
        await writeFile(copy, content, { mode: isExecutable ? 0o700 : 0o600 });
      }
      return { kind: "copied" };
    },
  };
}
