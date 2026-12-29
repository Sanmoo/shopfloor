import type { ListedFile } from "../../src/domain/files.ts";

/** `size`: only when it is not the one of the content. */
export type ExampleFile = {
  readonly content: string | Uint8Array;
  readonly kind?: ListedFile["kind"];
  readonly size?: number;
};
export type ExampleFiles = Readonly<Record<string, ExampleFile>>;

const factory = `version: 1
profiles:
  sonnet: { harness: pi, provider: claude-bridge, model: claude-sonnet-5-6, reasoning: high, credential: claude-login }
mcpServers:
  logs: { url: "https://mcp.logs.example/mcp", credential: logs-mcp }
targetDefaults:
  base: main
  implementation: standard
  environment: { from: target }
targets:
  shop: { repository: acme/shop }
  api:
    repository: acme/api
    environment: { from: definition, name: api }
    allowedDestinations: [claude-bridge, "mcp:logs"]
sourceDefaults: { admissionLabel: ready-for-agent }
sources:
  shop-issues: { tracker: github, target: shop }
  api-issues: { tracker: github, target: api }
`;

const builder = `description: Implementa o Ticket.
models: [sonnet]
skills: [tdd]
tools: [read, bash, edit, write, readTracker, requestPreservation]
mcp: { logs: [search_logs] }
delegates: [spec-reviewer]
`;

const reviewer = `description: Confere a Mudança contra o Ticket.
models: [sonnet]
tools: [read, bash, readTracker]
`;

const standard = `description: Uma atividade, com a revisão feita pelo próprio agente.
limits:
  total: { minutes: 180, costUsd: 20 }
  activity: { attempts: 3, minutes: 90, costUsd: 12.5 }
entries:
  implement:
    - activity: build
      agent: builder
      prompt: prompts/build.md
      sandbox: heavy
      modifiesChange: true
      result:
        title: { type: text, maxLength: 256, requiredWhen: noPullRequest }
        body: { type: text, maxLength: 20000, requiredWhen: noPullRequest }
        justification: { type: text, maxLength: 4000, requiredWhen: noNewVersion }
        alerts: { type: alerts }
    - choose: has-change
      cases:
        - when: { value: build.change.exists, is: false }
          steps:
            - end: nothing-to-change
              outcome: needsIntervention
              show: [{ title: Por que nada mudou, value: build.result.justification }]
      otherwise: { steps: [] }
    - publish: pull-request
      title: build.result.title
      body: build.result.body
      show: [{ value: build.result.alerts }]
    - end: published
      outcome: complete
`;

/** A small Definition, complete and without any diagnostic. */
export const example: ExampleFiles = {
  "factory.yaml": { content: factory },
  "agents/builder.yaml": { content: builder },
  "agents/spec-reviewer.yaml": { content: reviewer },
  "processes/standard.yaml": { content: standard },
  "prompts/build.md": { content: "Implemente o Ticket.\n" },
  "skills/tdd/SKILL.md": {
    content: "---\nname: tdd\ndescription: Escreve o teste antes.\n---\n\nEscreva o teste antes.\n",
  },
  "skills/tdd/scripts/run.sh": { content: "npm test\n", kind: "executable" },
  "environments/api/Dockerfile": { content: "FROM debian:13\n" },
};

/** The example with one file more, or with another one in its place. */
export const withFile = (path: string, file: ExampleFile, files = example): ExampleFiles => ({
  ...files,
  [path]: file,
});

export function without(path: string): ExampleFiles {
  const { [path]: _removed, ...rest } = example;
  return rest;
}

/** The example with one change in a file. `from` appears only once there. */
export function changed(path: string, from: string, to: string, files = example): ExampleFiles {
  const content = String(files[path]?.content);
  if (content.split(from).length !== 2) throw new Error(`${path} does not have one ${from}`);
  return withFile(path, { content: content.replace(from, () => to) }, files);
}
