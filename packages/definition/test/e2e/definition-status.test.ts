import {
  definitionStatusContractTests,
  definitionStatusStandIn,
} from "../../api-test/definition-status.ts";
import type { DefinitionVersion } from "../../src/api/types.ts";
import { notRead } from "../../src/domain/diagnostic.ts";
import { example } from "../domain/example.ts";
import { definitionFor } from "./definition.ts";

const source = "acme/factory-definition";
const commit = "3".repeat(40);
const { problem } = notRead("O `git` não leu a fonte.", "Tente de novo.");
const act = { configurationRevision: 7, author: "ops" };
const minute = 60_000;

definitionStatusContractTests("stand-in", async () => {
  const status = definitionStatusStandIn();
  let minutes = 0;
  const next = () => `2026-12-26T10:0${(minutes += 1)}:00.000Z`;
  const setIntact = (intact: boolean) => (status.applied = { ...status.applied!, intact });
  return {
    open: async () => status,
    async apply(version) {
      const recordedAt = next();
      const previous = status.applied?.version ?? null;
      const number = status.entries.length + 1;
      status.entries = [{ ...act, number, version, previous, recordedAt }, ...status.entries];
      const { author } = act;
      const applied = { version, commit: version.slice(-40), appliedAt: recordedAt, author };
      status.applied = { ...applied, intact: true };
      return { ...act, recordedAt };
    },
    damage: async () => setIntact(false),
    repair: async () => setIntact(true),
    async readSource() {
      const at = next();
      status.source = { source, commit, triedAt: at, problem: null, lastReadAt: at };
      return { source, commit, at };
    },
    async failToRead() {
      const at = next();
      const { message } = problem;
      status.source = { ...status.source!, commit: null, triedAt: at, problem: message };
      return { problem: message, at };
    },
  };
});

definitionStatusContractTests("real", async (t) => {
  const { clock, state, commits, neighbors, module, restart, keep, apply, check, damage } =
    await definitionFor(t);
  const { trustSource } = neighbors;
  trustSource.values = { ...trustSource.values!, revision: act.configurationRevision };
  let applied: DefinitionVersion;
  const now = () => clock.now().toString({ fractionalSecondDigits: 3 });
  /** Goes to the tip of the branch, one minute later. */
  const readTip = async () => {
    await clock.advance(minute);
    commits[commit] = example;
    state.tips = { trunk: commit };
    await module().definitionApplication.check({ commit: null });
    return now();
  };
  return {
    open: async () => (await restart()).definitionStatus,
    async apply(version) {
      applied = version;
      await keep(version, example);
      await clock.advance(minute);
      await apply(version);
      return { ...act, recordedAt: now() };
    },
    damage: () => damage(applied, "prompts/build.md"),
    repair: () => check(applied),
    readSource: async () => ({ source, commit, at: await readTip() }),
    async failToRead() {
      state.problem = problem;
      return { problem: problem.message, at: await readTip() };
    },
  };
});
