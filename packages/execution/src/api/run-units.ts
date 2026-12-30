export type RunUnits = {
  /** The unit is over: nothing more is asked for it. Repeating keeps the first instant. Also for a unit that never started a run. */
  end(request: {
    readonly unit: string;
    readonly endedAt: string;
  }): Promise<{ readonly kind: "recorded" }>;
};
