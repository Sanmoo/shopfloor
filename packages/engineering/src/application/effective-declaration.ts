import type { ChangeAroundActivity } from "@factory/execution/api/change-around-activity";
import type { DeclarationCheck } from "@factory/resources/api/declaration-check";
import type { DeclarationFile } from "@factory/resources/api/types";
import type { Change } from "../domain/change.ts";
import {
  declarationInvalid,
  declarationMissing,
  definitionUnreadable,
  type Fact,
  tooManyFiles,
  unitEnded,
  versionDamaged,
} from "../domain/fact.ts";
import type { BringTarget } from "./bring-target.ts";
import type {
  AnswerRecords,
  ChangeRepository,
  CommittedFiles,
  DeclarationRequest,
  DefinitionFiles,
  LocalRepositories,
} from "./ports.ts";

type Answer = Awaited<ReturnType<ChangeAroundActivity["effectiveDeclaration"]>>;
type Read =
  | { readonly kind: "read"; readonly files: readonly DeclarationFile[] }
  | Exclude<Answer, { readonly kind: "identified" }>;
type Whole = DeclarationFile & { readonly content: Uint8Array };

/** Where the target keeps its Declaration. */
export const folder = ".factory";
const inconclusive = { kind: "inconclusive" } as const;
const blocked = (fact: Fact) => ({ kind: "blocked", fact }) as const;

export function createEffectiveDeclaration(deps: {
  readonly changes: Pick<ChangeRepository, "find">;
  readonly answers: AnswerRecords;
  readonly bringTarget: BringTarget;
  readonly repositories: Pick<LocalRepositories, "has" | "keep">;
  readonly committedFiles: Pick<CommittedFiles, "readFolder">;
  readonly definitionFiles: DefinitionFiles;
  readonly declarationCheck: DeclarationCheck;
}): ChangeAroundActivity["effectiveDeclaration"] {
  const { changes, answers, bringTarget, repositories, committedFiles } = deps;

  function find(unit: string): Change {
    const change = changes.find(unit);
    if (change === undefined) throw new Error(`the unit ${unit} does not exist`);
    return change;
  }

  async function readInTarget(unit: string, commit: string): Promise<Read> {
    const { number } = find(unit).identity!;
    if (!repositories.has(number)) {
      // Its folder is gone. What came from GitHub comes again.
      const brought = await bringTarget(unit);
      if (brought.kind !== "kept") return brought;
    }
    // It may have gone and come back for another unit. If the commit did not come back, the reading says it.
    await repositories.keep({ number, unit, commit });
    const read = await committedFiles.readFolder({ number, commit, folder });
    switch (read.kind) {
      case "read":
        return read;
      case "missing":
        return blocked(declarationMissing(`${folder}/`));
      case "too-large":
        return blocked(declarationInvalid([tooManyFiles]));
      case "damaged":
        return blocked(versionDamaged);
      case "failed":
        return inconclusive;
    }
  }

  async function readAt(unit: string, commit: string): Promise<Read> {
    const { environment, asked } = find(unit);
    if (environment.from === "target") return await readInTarget(unit, commit);
    const from = { version: asked.definition, folder: `environments/${environment.name}` };
    const read = await deps.definitionFiles.read(from);
    return read.kind === "read" ? read : blocked(definitionUnreadable);
  }

  async function answerTo(request: DeclarationRequest): Promise<Answer> {
    const { unit } = request;
    const { endedAt, startCommit } = find(unit);
    const known = answers.declaredIn(request);
    if (known === undefined && endedAt !== null) return blocked(unitEnded);
    const declared = known ?? startCommit;
    const from =
      declared === null ? await bringTarget(unit) : ({ kind: "kept", commit: declared } as const);
    if (from.kind !== "kept") return from;

    const read = await readAt(unit, from.commit);
    if (read.kind !== "read") return read;
    if (known === undefined) {
      const checked = await deps.declarationCheck.check(read);
      if (checked.kind === "invalid") return blocked(declarationInvalid(checked.problems));
      answers.keepDeclared(request, from.commit);
    }
    // The check refuses a file without content.
    return { kind: "identified", files: read.files as readonly Whole[] };
  }

  /** Two that ask for the same at once share the answer: the target may move between two readings. */
  const asked = new Map<string, Promise<Answer>>();
  return async (request) => {
    const { unit, run, position, attempt, request: number } = request;
    const id = JSON.stringify([unit, run, position, attempt, number]);
    return await asked.getOrInsertComputed(id, () =>
      answerTo(request).finally(() => asked.delete(id)),
    );
  };
}
