import type { CandidateValidation } from "../api/candidate-validation.ts";
import type { Change } from "../api/definition-application.ts";
import type { LiveBindings } from "../api/live-bindings.ts";
import type { Diagnostic } from "../api/types.ts";
import { changesBetween } from "../domain/changes.ts";
import type { Reading } from "../domain/content.ts";
import { inOrder, type NotRead } from "../domain/diagnostic.ts";
import { checkFiles } from "../domain/files.ts";
import { readingAfter } from "../domain/installation.ts";
import { checkRules } from "../domain/rules.ts";
import { type VersionFile, versionFiles, versionOf } from "../domain/version.ts";
import type { KeptVersions, LoadedVersion } from "./kept-versions.ts";
import type {
  DefinitionSource,
  InstallationRepository,
  Search,
  VersionRepository,
} from "./ports.ts";

type CommitSearch = Search & { readonly commit: string };

type Candidate = Reading & {
  readonly kind: "found";
  readonly files: readonly VersionFile[];
  /** Its kept copy was damaged. */
  readonly repaired: boolean;
  /** For when nothing in the text refuses it. */
  readonly keep: () => Promise<LoadedVersion>;
};

export type Judged = {
  readonly kind: "valid" | "refused" | "inconclusive";
  readonly changes: readonly Change[] | null;
  readonly diagnostics: readonly Diagnostic[];
  readonly repaired: boolean;
};

type Asked = {
  readonly deadlineAt: string;
  /** After the others answered, and before whoever sees the live uses is asked. */
  readonly beforeLiveUses?: () => Promise<void>;
};

/** Finds a candidate and says whether it serves: the same for who only wants to know and for who applies it. */
export function createCandidates(deps: {
  readonly versions: VersionRepository;
  readonly keptVersions: KeptVersions;
  readonly installation: InstallationRepository;
  readonly source: DefinitionSource;
  readonly readDefinition: (files: ReadonlyMap<string, Uint8Array>) => Reading;
  readonly sha256: (content: Uint8Array) => string;
  // By the name of the module.
  readonly candidateValidation: Readonly<Record<string, CandidateValidation>>;
  readonly liveBindings: Readonly<Record<string, LiveBindings>>;
  readonly now: () => string;
}) {
  const { versions, keptVersions, installation, source, sha256, candidateValidation, now } = deps;

  /** Every time that somebody went to the source, for who asks later how it is. */
  function note(from: string, found: { readonly kind: "read"; readonly commit: string } | NotRead) {
    const outcome =
      found.kind === "read"
        ? { commit: found.commit, problem: null }
        : { commit: null, problem: found.problem.message };
    installation.observe((current) =>
      readingAfter(current, { source: from, triedAt: now(), ...outcome }),
    );
  }

  /** A version that is already kept. Only a damaged copy needs the source. */
  async function open(search: CommitSearch): Promise<Candidate | NotRead> {
    const found = (loaded: LoadedVersion, repaired: boolean): Candidate => ({
      kind: "found",
      content: loaded.content,
      diagnostics: [],
      locate: loaded.locate,
      files: loaded.kept.files,
      repaired,
      keep: async () => loaded,
    });

    const loaded = await keptVersions.reload(versionOf(search.source, search.commit));
    if (loaded) return found(loaded, false);
    const repair = await keptVersions.repair(search);
    const isRead = repair.kind !== "not-read";
    note(search.source, isRead ? { kind: "read", commit: search.commit } : repair);
    return isRead ? found(repair.loaded, true) : repair;
  }

  async function fetch(search: CommitSearch) {
    const fetched = await source.withCommit(search, async ({ files, read }) => {
      const diagnostics = checkFiles(files);
      if (diagnostics.length > 0) return { kind: "refused", diagnostics } as const;
      const contents = await read();
      if (contents.kind === "not-read") return contents;
      return { kind: "fetched", files, contents: contents.files } as const;
    });
    note(
      search.source,
      fetched.kind === "not-read" ? fetched : { kind: "read", commit: search.commit },
    );
    if (fetched.kind !== "fetched") return fetched;
    const { files, contents } = fetched;
    return {
      ...deps.readDefinition(contents),
      kind: "found",
      files: versionFiles(files, contents, sha256),
      repaired: false,
      keep: () => keptVersions.keep({ ...search, files, contents }),
    } satisfies Candidate;
  }

  /** What the other modules say. Whoever sees the live uses is asked last. */
  async function ask({ kept, offer }: LoadedVersion, { deadlineAt, beforeLiveUses }: Asked) {
    const askAll = async (seesLiveUses: boolean) =>
      await Promise.all(
        Object.entries(candidateValidation)
          .filter(([name]) => Object.hasOwn(deps.liveBindings, name) === seesLiveUses)
          .map(([, module]) => module.validate({ candidate: kept.version, offer, deadlineAt })),
      );
    const slow = await askAll(false);
    await beforeLiveUses?.();
    return [...slow, ...(await askAll(true))];
  }

  return {
    open,

    async tip(search: Search & { readonly branch: string }) {
      const tip = await source.tip(search);
      note(search.source, tip);
      return tip;
    },

    /** `references`: the reserved ones. `applied`: read after the candidate, whose repair may repair it too. */
    async judge(
      search: CommitSearch,
      given: Asked & {
        readonly references: readonly string[];
        readonly applied: () => Promise<LoadedVersion | null | undefined>;
      },
    ): Promise<Judged> {
      const isKept = versions.find(versionOf(search.source, search.commit)) !== undefined;
      const candidate = await (isKept ? open(search) : fetch(search));
      const unread = { changes: null, repaired: false };
      if (candidate.kind === "not-read") {
        return { ...unread, kind: "inconclusive", diagnostics: [candidate.problem] };
      }
      const { diagnostics } = candidate;
      if (candidate.kind === "refused" || candidate.content === null) {
        return { ...unread, kind: "refused", diagnostics };
      }

      const { content, files, locate, repaired } = candidate;
      const applied = diagnostics.length === 0 ? await given.applied() : null;
      const changes = applied
        ? changesBetween(
            { content: applied.content, files: applied.kept.files },
            { content, files },
          )
        : null;
      const text = [...diagnostics, ...checkRules(content, given.references).map(locate)];
      if (text.some(({ severity }) => severity === "error")) {
        return { kind: "refused", changes, diagnostics: inOrder(text), repaired };
      }

      const answers = await ask(await candidate.keep(), given);
      const said = answers.map(({ kind }) => kind);
      const findings = answers.flatMap((answer) => answer.findings).map(locate);
      const judged = { changes, diagnostics: inOrder([...text, ...findings]), repaired };
      if (said.includes("incompatible")) return { ...judged, kind: "refused" };
      return { ...judged, kind: said.includes("inconclusive") ? "inconclusive" : "valid" };
    },
  };
}
