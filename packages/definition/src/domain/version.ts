import type { DefinitionVersion } from "../api/types.ts";
import type { ListedFile } from "./files.ts";

/** `digest`: the SHA-256 of the content. */
export type VersionFile = {
  readonly path: string;
  readonly digest: string;
  readonly isExecutable: boolean;
};

/** One commit of a repository. It never changes. */
export type KeptVersion = {
  readonly version: DefinitionVersion;
  readonly repository: string;
  readonly commit: string;
  readonly files: readonly VersionFile[];
};

export const versionOf = (repository: string, commit: string): DefinitionVersion =>
  `${repository}@${commit}`;

/** The files of a commit, as a version has them. `contents`: of every one, by the path. */
export const versionFiles = (
  listed: readonly ListedFile[],
  contents: ReadonlyMap<string, Uint8Array>,
  sha256: (content: Uint8Array) => string,
): VersionFile[] =>
  listed.map(({ path, kind }) => ({
    path,
    digest: sha256(contents.get(path)!),
    isExecutable: kind === "executable",
  }));

/** What a file is, to tell whether it is still the same. */
export const byPath = (files: readonly VersionFile[]) =>
  new Map(files.map(({ path, digest, isExecutable }) => [path, `${digest} ${isExecutable}`]));

/** The path of every file that is not the same in the two lists. */
export function differencesBetween(
  kept: readonly VersionFile[],
  found: readonly VersionFile[],
): string[] {
  const [before, after] = [byPath(kept), byPath(found)];
  const paths = new Set([...before.keys(), ...after.keys()]);
  return [...paths].filter((path) => before.get(path) !== after.get(path));
}
