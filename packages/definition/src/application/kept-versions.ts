import type { DefinitionContent } from "../api/definition-content.ts";
import type { Definition, DefinitionVersion, Offer } from "../api/types.ts";
import type { Content, Reading } from "../domain/content.ts";
import { definitionOf, offerOf } from "../domain/definition.ts";
import { notRead, type NotRead } from "../domain/diagnostic.ts";
import type { ListedFile } from "../domain/files.ts";
import {
  differencesBetween,
  type KeptVersion,
  type VersionFile,
  versionFiles,
  versionOf,
} from "../domain/version.ts";
import type { Contents, DefinitionSource, Search, VersionRepository } from "./ports.ts";

type Files = ReadonlyMap<string, Uint8Array>;

/** A commit whose text was accepted. `source`: as in the Configuration. `contents`: of every file of the list, by the path. */
export type AcceptedCommit = {
  readonly source: string;
  readonly commit: string;
  readonly files: readonly ListedFile[];
  readonly contents: Files;
};

export type LoadedVersion = {
  readonly kept: KeptVersion;
  readonly definition: Definition;
  readonly offer: Offer;
  readonly content: Content;
  readonly locate: Reading["locate"];
};

export type Damage = {
  readonly version: DefinitionVersion;
  /** In the Definition. */
  readonly path: string;
  /** On the disk of the Installation. */
  readonly file: string;
};

export type KeptVersions = {
  /** undefined: the kept copy is damaged. A version that was never kept throws. */
  load: (version: DefinitionVersion) => Promise<LoadedVersion | undefined>;
  /** The same, from the disk now, also if it was already read. */
  reload: (version: DefinitionVersion) => Promise<LoadedVersion | undefined>;
  /** Keeps it, and reads it back as everyone will. A version that is already kept stays as it is. */
  keep: (accepted: AcceptedCommit) => Promise<LoadedVersion>;
  /** Brings a kept version from the source again. If a file is not the one that was kept, nothing is written. */
  repair: (
    search: Search & { readonly commit: string },
  ) => Promise<{ readonly kind: "repaired"; readonly loaded: LoadedVersion } | NotRead>;
  copyFolder: DefinitionContent["copyFolder"];
  /** Removes what a fall left between a file and the version that would have it. */
  recover: () => Promise<void>;
};

export function createKeptVersions(deps: {
  readonly versions: VersionRepository;
  readonly contents: Contents;
  readonly source: DefinitionSource;
  /** Only the form of each file: the rules were checked before it was kept. */
  readonly readDefinition: (files: Files) => Reading;
  readonly sha256: (content: Uint8Array) => string;
  readonly reportDamage: (damage: Damage) => void;
}): KeptVersions {
  const { versions, contents, source, sha256 } = deps;
  /** The ones whose copy was whole when this process read it. Two readers at once share the same reading. */
  const memory = new Map<DefinitionVersion, Promise<LoadedVersion | undefined>>();

  function find(version: DefinitionVersion): KeptVersion {
    const kept = versions.find(version);
    if (kept === undefined) throw new Error(`the version ${version} was never kept`);
    return kept;
  }

  /** Who finds the damage takes the version from the memory: from then on, nobody reads it. */
  async function readFile(version: DefinitionVersion, { path, digest }: VersionFile) {
    const content = await contents.read(digest);
    if (content === undefined) {
      memory.delete(version);
      deps.reportDamage({ version, path, file: contents.pathOf(digest) });
    }
    return content;
  }

  async function readFromDisk(version: DefinitionVersion): Promise<LoadedVersion | undefined> {
    const kept = find(version);
    const files = new Map<string, Uint8Array>();
    for (const file of kept.files) {
      const content = await readFile(version, file);
      if (content === undefined) return undefined;
      files.set(file.path, content);
    }
    const { content, diagnostics, locate } = deps.readDefinition(files);
    if (content === null || diagnostics.length > 0) {
      throw new Error(`the version ${version} was kept with an error in its text`);
    }
    const definition = definitionOf(version, content);
    return { kept, definition, offer: offerOf(content), content, locate };
  }

  function load(version: DefinitionVersion) {
    const known = memory.get(version);
    if (known) return known;
    const loading = readFromDisk(version);
    memory.set(version, loading);
    // Who asked receives the failure. The next one tries again.
    loading.catch(() => memory.delete(version));
    return loading;
  }

  function reload(version: DefinitionVersion) {
    memory.delete(version);
    return load(version);
  }

  /** What was just written, as everyone will read it. */
  async function readBack(version: DefinitionVersion): Promise<LoadedVersion> {
    const loaded = await reload(version);
    if (loaded === undefined) throw new Error(`the version ${version} was damaged while kept`);
    return loaded;
  }

  async function addMissing(files: Files): Promise<void> {
    for (const content of files.values()) {
      if ((await contents.read(sha256(content))) === undefined) await contents.add(content);
    }
  }

  return {
    load,
    reload,

    async keep({ source: repository, commit, files, contents: read }) {
      const version = versionOf(repository, commit);
      await addMissing(read);
      // Someone else may have kept it in the meantime.
      if (versions.find(version) === undefined) {
        versions.create({ version, repository, commit, files: versionFiles(files, read, sha256) });
      }
      return await readBack(version);
    },

    async repair(search) {
      const { commit } = search;
      const version = versionOf(search.source, commit);
      const kept = find(version);
      return await source.withCommit(search, async ({ files, read }) => {
        const found = await read();
        if (found.kind === "not-read") return found;
        const different = differencesBetween(kept.files, versionFiles(files, found.files, sha256));
        if (different.length > 0) {
          const names = different.map((path) => `\`${path}\``).join(", ");
          return notRead(
            `O commit \`${commit}\` não é mais igual à cópia guardada, em ${names}. Nada foi regravado.`,
            "Se nenhum Trabalho usa esta versão, aplique outra.",
          );
        }
        // Who found the damage already took the version from the memory.
        await addMissing(found.files);
        return { kind: "repaired", loaded: await readBack(version) } as const;
      });
    },

    async copyFolder({ version, folder, into }) {
      const loaded = await load(version);
      if (loaded === undefined) return { kind: "unreadable" };
      const files = loaded.kept.files.filter(({ path }) => path.startsWith(`${folder}/`));
      if (files.length === 0) throw new Error(`the version ${version} has no folder ${folder}`);
      for (const file of files) {
        const content = await readFile(version, file);
        if (content === undefined) return { kind: "unreadable" };
        const path = `${into}${file.path.slice(folder.length)}`;
        await contents.copyTo(path, content, file.isExecutable);
      }
      return { kind: "copied" };
    },

    recover: () => contents.keepOnly(versions.digests()),
  };
}
