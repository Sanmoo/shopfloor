import type { DeclarationFile } from "../api/types.ts";
import { declarationDigest } from "./declaration.ts";

/** Of a Declaration without problems: every one is a regular file. */
export type SoundFile = DeclarationFile & { readonly content: Uint8Array };
type Sha256 = (content: string | Uint8Array) => string;

/** What the Release brings to the images of one type of provider. */
export type FactoryPart = {
  /** The text at the end of the Dockerfile. */
  readonly addition: string;
  /** The SHA-256 of the environment contract, and of the program. */
  readonly contract: string;
  readonly program: string;
  readonly type: string;
};

/** What the Factory adds to the end of the Dockerfile of the team. */
export const addition = `COPY .factory-sandbox/program /factory/program
RUN ["/factory/program", "record"]
USER root
RUN ["/factory/program", "seal"]
ENTRYPOINT []
CMD ["/factory/program", "idle"]
`;

/** The same content gives the same image, whoever asks for it. */
export function recipeOf(
  files: readonly SoundFile[],
  { addition: text, contract, program, type }: FactoryPart,
  sha256: Sha256,
): string {
  // The keys are in alphabetical order.
  const part = sha256(JSON.stringify({ addition: text, contract, program, type }));
  return sha256(`${declarationDigest(files, sha256)}\n${part}\n`);
}
