import type { Definition, DefinitionVersion } from "./types.ts";

export type DefinitionContent = {
  /** The version new entries use. `nothing-applied` also when its kept copy is damaged. Local read: allowed inside a mutex. */
  applied(): Promise<
    | { readonly kind: "applied"; readonly version: DefinitionVersion }
    | { readonly kind: "nothing-applied" }
  >;
  /**
   * A kept version: the applied one, a bound one or a candidate under validation. The same version always gives the same content, also after
   * another one is applied and after a restart. `unreadable`: the kept copy is damaged; it says nothing about the version, and asking again
   * later may answer `read`. A version that was never kept is a defect of the caller, and throws. Local read: allowed inside a mutex.
   */
  read(request: {
    readonly version: DefinitionVersion;
  }): Promise<
    { readonly kind: "read"; readonly definition: Definition } | { readonly kind: "unreadable" }
  >;
  /**
   * Copies one folder of the version into `into`, an empty folder of the caller. `folder` is relative to the root of the Definition
   * (`skills/tdd`, `environments/shop`). Paths in `into` are relative to `folder`. Files get mode 0600,
   * or 0700 when executable in the commit. After `unreadable`, or a crash, `into` may have a part of the files. A folder the version does
   * not have is a defect of the caller, and throws.
   */
  copyFolder(request: {
    readonly version: DefinitionVersion;
    readonly folder: string;
    readonly into: string;
  }): Promise<{ readonly kind: "copied" } | { readonly kind: "unreadable" }>;
};
