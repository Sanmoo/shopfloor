import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { ModelQueue } from "@factory/definition/api/model-queue";
import { usesClaudeCode } from "../domain/claude-code.ts";

/** What the applied Definition needs and this Release does not have: one text for each. What cannot be read refuses nothing. */
export function createAppliedDefinitionChecks({
  definitionContent,
  modelQueue,
  hasClaudeCode,
  release,
}: {
  readonly definitionContent: DefinitionContent;
  readonly modelQueue: ModelQueue;
  readonly hasClaudeCode: () => boolean;
  /** Where the team installs Claude Code. */
  readonly release: string;
}): () => Promise<readonly string[]> {
  async function isClaudeCodeUsed(): Promise<boolean> {
    const applied = await definitionContent.applied();
    if (applied.kind === "nothing-applied") return false;
    const content = await definitionContent.read(applied);
    if (content.kind === "unreadable") return false;
    for (const agent of Object.keys(content.definition.agents)) {
      const queue = await modelQueue.current({ agent });
      if (queue.kind === "offered" && queue.profiles.some(usesClaudeCode)) return true;
    }
    return false;
  }

  return async () => {
    // First, because it costs less than reading the Definition.
    if (hasClaudeCode() || !(await isClaudeCodeUsed())) return [];
    return [
      `O Claude Code não está instalado nesta Release, e a Definição aplicada usa ele. Rode \`npm ci --omit=dev\` em \`${release}\`.`,
    ];
  };
}
