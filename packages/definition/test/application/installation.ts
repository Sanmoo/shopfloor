import { textOf } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import { createMutex } from "@factory/shared/mutex";
import { sha256 } from "../../src/adapters/contents.ts";
import { type Files, readDefinition } from "../../src/adapters/definition.ts";
import type { DefinitionVersion, Finding } from "../../src/api/types.ts";
import { createCandidates } from "../../src/application/candidate.ts";
import { createConfigurationValidation } from "../../src/application/configuration-validation.ts";
import { createDefinitionApplication } from "../../src/application/definition-application.ts";
import { createKeptVersions } from "../../src/application/kept-versions.ts";
import type { Reading } from "../../src/domain/content.ts";
import { errorIn, notRead } from "../../src/domain/diagnostic.ts";
import { type KeptVersion, versionOf } from "../../src/domain/version.ts";
import { example, type ExampleFiles } from "../domain/example.ts";
import { contentsInMemory } from "../doubles/contents.ts";
import {
  installationInMemory,
  type KeptInstallation,
  versionsInMemory,
} from "../doubles/records.ts";
import { sourceInMemory, type SourceState } from "../doubles/source.ts";
import { endless } from "../doubles/writes.ts";
import { neighborsOf } from "../neighbors.ts";

export const source = "acme/factory-definition";
export const [c1, c2, c3] = ["1", "2", "3"].map((digit) => digit.repeat(40)) as [
  string,
  string,
  string,
];
export const [d1, d2, d3] = [c1, c2, c3].map((commit) => versionOf(source, commit)) as [
  DefinitionVersion,
  DefinitionVersion,
  DefinitionVersion,
];

/** What a module says when the candidate does not serve, or when it does not know. */
export const refusal = (finding: Partial<Finding>) =>
  ({
    kind: "incompatible",
    findings: [{ ...errorIn("agent-in-use", null, "Não serve.", "Troque."), ...finding }],
  }) as const;
export const doubt = (message: string) => {
  const {
    file: _file,
    line: _line,
    column: _column,
    ...finding
  } = notRead(message, "Tente.").problem;
  return { kind: "inconclusive", findings: [finding] } as const;
};

const readings = new Map<string, Reading>();
/** It only depends on the files, and these tests read the same few versions hundreds of times. */
function readOnce(files: Files): Reading {
  const key = [...files].map(([path, bytes]) => `${path} ${sha256(bytes)}`).join("\n");
  const reading = readings.get(key) ?? readDefinition(files);
  readings.set(key, reading);
  return reading;
}

type Watch = <Port extends object>(port: Port, name: string) => Port;

/** A new Installation, over doubles. `c1`, at the tip of the branch, is the example. */
export function newInstallation() {
  const writes = endless();
  const bytes = new Map<string, Uint8Array>();
  const versions = new Map<DefinitionVersion, KeptVersion>();
  const kept: KeptInstallation = { applications: [], source: null, receipts: new Map() };
  const commits: Record<string, ExampleFiles> = { [c1]: example };
  /** How many times the source was asked for something. */
  const asked = { times: 0 };
  const state: SourceState = {
    tips: { trunk: c1 },
    commits,
    problem: null,
    wait: async () => void (asked.times += 1),
  };
  const clock = controlledClock("2026-12-26T10:00:00.000Z");
  const neighbors = neighborsOf(source);
  const whileUnchanged = createMutex(2);

  const doubles = {
    versions: versionsInMemory(versions, writes),
    contents: contentsInMemory(bytes, writes),
    ...installationInMemory(kept, writes),
    source: sourceInMemory(state),
  };

  /** Again over the same records, as another process. `watch`: receives each port and contract, and answers what is used in its place. */
  const create = (watch: Watch = (port) => port) => {
    const now = () => textOf(clock.now());
    const watched = <Ports extends Record<string, object>>(all: Ports, of = "") =>
      Object.fromEntries(
        Object.entries(all).map(([name, port]) => [name, watch(port, of + name)]),
      ) as Ports;
    const ports = watched(doubles);
    const { candidateValidation, liveBindings, ...contracts } = neighbors;
    const others = {
      ...watched(contracts),
      candidateValidation: watched(candidateValidation, "validation of "),
      liveBindings: watched(liveBindings, "bindings of "),
    };
    const tools = { readDefinition: readOnce, sha256, now };
    const keptVersions = createKeptVersions({ ...ports, ...tools, reportDamage: () => {} });
    const candidates = createCandidates({ ...ports, ...tools, ...others, keptVersions });
    const application = createDefinitionApplication({
      ...ports,
      ...others,
      candidates,
      keptVersions,
      whileUnchanged,
      now,
      elapsed: () => clock.elapsed(),
    });
    const validation = createConfigurationValidation({
      ...ports,
      ...others,
      load: keptVersions.load,
    });
    return { application, keptVersions, validation };
  };
  return {
    writes,
    bytes,
    versions,
    kept,
    commits,
    asked,
    state,
    clock,
    neighbors,
    whileUnchanged,
    doubles,
    create,
  };
}

export type Installation = ReturnType<typeof newInstallation>;

export const commandOf = (number: number) => ({ id: `1-${number}`, author: "ops" });

/** Steering looks at its live uses: `agents` has the agent that each one still needs. */
export function judgeLiveUses(
  { neighbors }: Pick<Installation, "neighbors">,
  agents: Readonly<Record<string, string>>,
) {
  neighbors.candidateValidation.steering.answerTo = async ({ offer }) => {
    const { bindings } = await neighbors.liveBindings.steering.current();
    const affected = bindings
      .flatMap(({ uses }) => uses)
      .filter((use) => !Object.hasOwn(offer.queues, agents[use]!));
    return affected.length > 0 ? refusal({ affected }) : { kind: "compatible", findings: [] };
  };
}

/** Changes one byte of the kept copy of a file. */
export function damage({ bytes, commits }: Installation, commit: string, path: string) {
  bytes.set(sha256(commits[commit]![path]!.content), Buffer.from("another"));
}
