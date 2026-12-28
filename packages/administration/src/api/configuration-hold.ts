export type ConfigurationHold = {
  /** Runs `work` while no revision of the Configuration can be created, one caller at a time, in order of arrival.
   *  Inside, only local reads and transactions of the own database: no network, program, large file or wait.
   *  The Configuration is read inside by the same functions as always. If `work` throws, the next one goes on. */
  whileUnchanged<T>(work: () => Promise<T>): Promise<{ readonly kind: "done"; readonly result: T }>;
};
