/** The provider of the subscription of Anthropic, which only Claude Code reaches. */
export const subscription = "claude-bridge";

export const usesClaudeCode = (profile: { readonly provider: string }): boolean =>
  profile.provider === subscription;
