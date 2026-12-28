/** `instead`: only of a value. What this Release accepts in its place. */
export type Capability = { readonly stage: string; readonly instead?: string };

export const manySlots = "sum of `capacity` above 1";

/** What this Release does not have yet: a key, by its path, or a value of it. It wins over the schema. */
export const futureCapabilities = {
  simultaneousActivities: { stage: "0.3 — Processo do time" },
  [manySlots]: { stage: "0.4 — Lote autorizado" },
  "sandboxProviders[].type: daytona": { stage: "0.4 — Lote autorizado", instead: "`lizard`" },
  "definition.apply: automatic": { stage: "0.6 — Instalação operável", instead: "`explicit`" },
  "sandboxProviders[].type: lambda": { stage: "0.6 — Instalação operável", instead: "`lizard`" },
  retentionDays: { stage: "0.6 — Instalação operável" },
  dashboard: { stage: "0.6 — Instalação operável" },
  alert: { stage: "0.6 — Instalação operável" },
  lightSandboxes: { stage: "0.7 — Triagem" },
  triageMinutesPerDay: { stage: "0.7 — Triagem" },
  trackers: { stage: "0.11 — Jira" },
} as const satisfies Record<string, Capability>;

export type Capabilities = Partial<Record<keyof typeof futureCapabilities, Capability>>;
