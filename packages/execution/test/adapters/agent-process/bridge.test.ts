import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { hasClaudeCode } from "../../../src/adapters/agent-process/bridge.ts";

test("finds Claude Code only when both of its packages are where npm links them", async () => {
  const root = await mkdtemp(join(tmpdir(), "bridge-"));
  onTestFinished(() => rm(root, { recursive: true }));
  const placeOf = (name: string) => join(root, ".store", name, "node_modules");
  const [ofBridge, ofSdk, ofProgram] = ["bridge", "sdk", "program"].map(placeOf);
  await mkdir(join(ofBridge!, "pi-claude-bridge"), { recursive: true });
  await mkdir(join(ofBridge!, "@anthropic-ai"));
  // As the Release leaves them: the links are there, and lead nowhere.
  const sdk = "@anthropic-ai/claude-agent-sdk";
  const program = `${sdk}-linux-x64`;
  await symlink(join(ofBridge!, "pi-claude-bridge"), join(root, "linked"));
  await symlink(join(ofSdk!, sdk), join(ofBridge!, sdk));
  expect(hasClaudeCode(join(root, "linked"))).toBe(false);

  await mkdir(join(ofSdk!, sdk), { recursive: true });
  await symlink(join(ofProgram!, program), join(ofSdk!, program));
  expect(hasClaudeCode(join(root, "linked"))).toBe(false);

  await mkdir(join(ofProgram!, program), { recursive: true });
  expect(hasClaudeCode(join(root, "linked"))).toBe(true);
});
