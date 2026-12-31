import type { ActivityRef, Fact, Risk } from "./types.ts";

/** `mayModify`: the activity may change the code of the unit. */
export type Around = ActivityRef & { readonly sandbox: string; readonly mayModify: boolean };

export type ChangeAroundActivity = {
  /** Before each sandbox. `request` grows with each sandbox to ask for and with each checkAgain. Only `identified` is kept. */
  effectiveDeclaration(request: ActivityRef & { readonly request: number }): Promise<
    | {
        readonly kind: "identified";
        readonly files: readonly {
          readonly path: string;
          readonly content: Uint8Array;
          readonly executable: boolean;
        }[];
      }
    | { readonly kind: "blocked"; readonly fact: Fact }
    | { readonly kind: "inconclusive" }
  >;
  /**
   * Puts the code in the sandbox: the last good point of the occurrence or, without one, the current version. Never what `integrity-lost` refused.
   * Identity: the attempt and the sandbox; only `ready` is kept by it. `inconclusive` also while Engineering holds the line: ask again.
   * `sandbox-unusable`: the sandbox answers and refuses to work; another one is needed.
   */
  prepare(request: Around): Promise<
    | {
        readonly kind: "ready";
        readonly checkouts: readonly {
          readonly repository: string;
          readonly path: string;
          readonly commit: string;
        }[];
        readonly change: ChangeFile | null;
        readonly recovery: readonly Fact[];
      }
    | { readonly kind: "blocked"; readonly fact: Fact }
    | { readonly kind: "inconclusive" }
    | { readonly kind: "sandbox-unusable"; readonly fact: Fact }
  >;
  /**
   * Writes the files of one commit of the unit into `into`, an empty folder of the caller, with their links as links and without `.git`.
   * Reads the Installation. If its copy of the repository is gone, that one comes again from GitHub first. The same request may be repeated on another empty folder. A commit the unit does not have is a defect.
   */
  copyCode(request: {
    readonly unit: string;
    readonly repository: string;
    readonly commit: string;
    readonly into: string;
  }): Promise<{ readonly kind: "copied" } | { readonly kind: "inconclusive" }>;
  /** Judges what a delivery left. Identity: the attempt and `delivery`. The same delivery always gives the same answer, also without the sandbox. */
  inspect(request: Around & { readonly delivery: number }): Promise<
    /** `version`: the current one of the unit from now on, also when the activity left it as it was. null: there is none. */
    | {
        readonly kind: "acceptable";
        readonly version: string | null;
        readonly change: ChangeFacts | null;
      }
    /** For the agent, in English. */
    | { readonly kind: "correctable"; readonly reasons: readonly Fact[] }
    /** Not kept: the same delivery is judged again. */
    | { readonly kind: "not-preserved"; readonly risk: Risk }
    /** Never accepted nor handed out again. `fact`: the cause of the stop. */
    | { readonly kind: "integrity-lost"; readonly fact: Fact }
    /** Never judged, and the sandbox is gone. */
    | { readonly kind: "not-inspectable" }
  >;
};
/** What the agent reads about the change of its unit. `currentCommit` null: there is no version yet. */
export type ChangeFile = {
  readonly startCommit: string;
  readonly base: string;
  readonly currentCommit: string | null;
  readonly hasPullRequest: boolean;
};
/** `produced`: the activity made a new version, or the current one is not in the pull request yet. */
export type ChangeFacts = {
  readonly produced: boolean;
  readonly exists: boolean;
  readonly hasPullRequest: boolean;
};
