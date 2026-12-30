import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import type { ConstructionFiles } from "../application/construction-files.ts";
import { addition, type SoundFile } from "../domain/recipe.ts";
import { tar, type TarEntry } from "./tar.ts";

const contractFile = new URL("sandbox-program/contract.json", import.meta.url);
const contractForm = z.array(z.object({ id: z.string() }));
const folder = ".factory-sandbox";
/** The last line that matches decides: the team may leave out everything that starts with a point. */
const ignoreFiles = [".dockerignore", "Dockerfile.dockerignore"];
const neverIgnored = `\n!${folder}/**\n`;

export const sha256 = (content: string | Uint8Array): string =>
  createHash("sha256").update(content).digest("hex");

/** Each one after the one that has it. */
function foldersOf(files: readonly SoundFile[]): Set<string> {
  const folders = files.flatMap(({ path }) => {
    const segments = path.split("/").slice(0, -1);
    return segments.map((_, end) => segments.slice(0, end + 1).join("/"));
  });
  return new Set(folders);
}

function endOf(path: string): string {
  if (path === "Dockerfile") return `\n\n${addition}`;
  return ignoreFiles.includes(path) ? neverIgnored : "";
}

function* contextOf(files: readonly SoundFile[], program: Uint8Array): Generator<TarEntry> {
  const all = [...files, { path: `${folder}/program`, content: program, executable: true }];
  for (const path of foldersOf(all)) yield { path, content: null };
  for (const { path, content, executable } of all) {
    const whole = Buffer.concat([content, Buffer.from(endOf(path))]);
    yield { path, content: [whole], bytes: whole.length, isExecutable: executable };
  }
}

/** `path`: of the compiled program. Everything is read once: what identifies an image is what goes into it. */
export function constructionFilesFrom(path: string): ConstructionFiles {
  async function read() {
    const [program, contract] = await Promise.all([readFile(path), readFile(contractFile)]);
    const items = contractForm.parse(JSON.parse(contract.toString()));
    return {
      program,
      part: { addition, contract: sha256(contract), program: sha256(program) },
      // That the sandbox starts is proved by the report itself: the program inside answered.
      items: items.map(({ id }) => id).filter((id) => id !== "starts"),
    };
  }
  let kept: Awaited<ReturnType<typeof read>> | undefined;
  const files = async () => (kept ??= await read());
  return {
    factoryPart: async () => (await files()).part,
    contract: async () => (await files()).items,
    async pack(declaration, into) {
      const context = tar(contextOf(declaration, (await files()).program));
      await writeFile(into, context, { flag: "wx", mode: 0o600 });
    },
  };
}
