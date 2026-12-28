export type InstallationPreparation = {
  /** Creates what is missing in the root, and never replaces a file of the team. Repeating is safe, so there is no `command`.
   *  `created` and `kept`: paths from the root. `root-too-long`: nothing was created; the path of the socket has at most 107 bytes. */
  prepare(): Promise<
    | {
        readonly kind: "prepared";
        readonly created: readonly string[];
        readonly kept: readonly string[];
      }
    | { readonly kind: "root-too-long"; readonly socketBytes: number }
  >;
};
