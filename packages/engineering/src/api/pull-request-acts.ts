export type PullRequestActs = {
  /**
   * Replaces the block of the Work in the comment of the pull request. It may come before the pull request exists. `version` grows with each text.
   * `text`: up to 4 000 bytes in UTF-8, and without the beginning of a marker of the Factory. After the end of the unit, only one more is accepted,
   * once an integration is determined later. When several refusals hold together, the first of this list wins.
   */
  informWorkBlock(request: {
    readonly unit: string;
    readonly version: number;
    readonly text: string;
  }): Promise<{
    readonly kind: "unit-ended" | "not-newer" | "too-long" | "reserved-marker" | "recorded";
  }>;
};
