export type InstallationChanges = {
  /** Something changed in the Installation: the Configuration or the operating condition. It does not say what.
   *  Before answering, the implementer reads what concerns it and records whatever it now owes.
   *  Called again until it answers, also after a crash. Repeating changes nothing. */
  changed(): Promise<{ readonly kind: "noted" }>;
};
