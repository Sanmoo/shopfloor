import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";

/** Where npm links the extension of Pi that takes Claude Code as a provider of models. */
export const bridge = join(import.meta.dirname, "../../../node_modules/pi-claude-bridge");

/** Claude Code does not come in the Release: only a team that uses it installs it. `folder`: only a test changes it. */
export function hasClaudeCode(folder: string = bridge): boolean {
  try {
    // npm puts what a package needs beside it. The program itself is in a package of each system.
    const sdk = realpathSync(join(realpathSync(folder), "../@anthropic-ai/claude-agent-sdk"));
    return existsSync(`${sdk}-linux-x64`);
  } catch {
    // Its links lead nowhere.
    return false;
  }
}
