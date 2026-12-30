import type {
  Agent,
  AgentStep,
  ChooseStep,
  Diagnostic,
  EndStep,
  Finding,
  McpServer,
  Named,
  Profile,
  PublishStep,
  Source,
  Target,
} from "../api/types.ts";

/** Only what is written there: an activity takes from its process the ones it does not have. */
export type WrittenLimits = {
  readonly attempts?: number;
  readonly minutes?: number;
  readonly costMicroUsd?: number;
};
export type WrittenStep =
  | (Omit<AgentStep, "limits"> & { readonly limits: WrittenLimits })
  | (Omit<PublishStep, "limits"> & { readonly limits: Pick<WrittenLimits, "attempts"> })
  | (Omit<ChooseStep, "cases" | "otherwise"> & {
      readonly cases: readonly (Pick<ChooseStep["cases"][number], "when"> & WrittenSteps)[];
      readonly otherwise: WrittenSteps;
    })
  | EndStep;
export type WrittenSteps = { readonly steps: readonly WrittenStep[] };
export type WrittenProcess = {
  readonly description: string;
  readonly limits: {
    readonly total: Omit<WrittenLimits, "attempts">;
    readonly activity: WrittenLimits;
  };
  readonly entries: { readonly implement: readonly WrittenStep[] };
};
/** `models`: the names of the profiles, in order. */
export type WrittenAgent = Agent & { readonly models: readonly string[] };

/** What the files say, one by one: nobody compared a file with another yet. */
export type Content = {
  readonly profiles: Named<Profile>;
  readonly mcpServers: Named<McpServer>;
  readonly targets: Named<Target>;
  readonly sources: Named<Source>;
  readonly agents: Named<WrittenAgent>;
  readonly processes: Named<WrittenProcess>;
  readonly prompts: Named<string>;
  readonly skills: readonly string[];
  readonly environments: readonly string[];
  /** The components that have an error, as `agents/builder` or `profiles.sonnet`, and a list that could not be read, as `profiles`.
   *  They exist, and are not in the lists above. */
  readonly broken: ReadonlySet<string>;
};

export type Reading = {
  /** null: without a `factory.yaml` that this Release reads, nothing else was read. */
  readonly content: Content | null;
  readonly diagnostics: readonly Diagnostic[];
  /** Finds in the files what someone else found in the content. */
  readonly locate: (finding: Finding) => Diagnostic;
};
