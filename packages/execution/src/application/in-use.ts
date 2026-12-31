/** What this Controller does with the environment of each run, which no record says. */
export type InUse = {
  /** Until it ends, the operation may use the sandbox of the run. */
  during<Answer>(run: string, operation: () => Promise<Answer>): Promise<Answer>;
  /** Whether some operation may use it now. */
  has(run: string): boolean;
  /** The activities whose work began in this start, and did not get to an end yet: it may be waiting. By the object of each one. */
  readonly begun: Set<string>;
};

export function environmentsInUse(): InUse {
  const operations = new Set<{ readonly run: string }>();
  return {
    async during(run, operation) {
      const use = { run };
      operations.add(use);
      try {
        return await operation();
      } finally {
        operations.delete(use);
      }
    },
    has: (run) => operations.values().some((each) => each.run === run),
    begun: new Set(),
  };
}
