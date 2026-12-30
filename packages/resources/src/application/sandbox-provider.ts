import type { Owner } from "../api/types.ts";
import type { SandboxLink } from "./sandbox-link.ts";

/** `key`: the content of the key file, read for this act. */
export type Access = {
  readonly key: string;
  readonly project: string;
  readonly region: string;
  readonly size: string;
};

/**
 * Who has the sandboxes. Each function has its own deadline and never throws for what the provider answers. Why
 * one has no answer, or was refused, goes to the log.
 *
 * `unanswered`: what was asked may or may not have been done. `failed`: a reading that concludes nothing.
 */
export type SandboxProvider = {
  /** For how long an instance that exists may not appear in `find`. */
  readonly propagationMinutes: number;
  /** `other`: the key works, and does not see the project. */
  account(access: Access): Promise<"reached" | "other" | "refused" | "failed">;
  /** One request, never repeated. `from`: what `readObject` gave, or what the instance that constructs an image starts from. */
  create(
    access: Access,
    request: {
      readonly resource: string;
      readonly mark: string;
      readonly owner: Owner;
      readonly auxiliary: boolean;
      readonly from: { readonly snapshot: string } | "construction";
    },
  ): Promise<
    | { readonly kind: "created"; readonly instance: string }
    | { readonly kind: "refused"; readonly cause: "limit" | "failure" | "invalid" }
    | { readonly kind: "unanswered" }
  >;
  read(access: Access, instance: string): Promise<"alive" | "terminal" | "absent" | "failed">;
  /** Complete, or `failed`. `instance` null: none carries that resource. `known`: the instances that already have a Resource; they are not asked. */
  find(
    access: Access,
    resource: string,
    known: readonly string[],
  ): Promise<
    { readonly kind: "found"; readonly instance: string | null } | { readonly kind: "failed" }
  >;
  /** An instance that is already absent is `accepted`. That it ended, only `read` proves. */
  end(access: Access, instance: string): Promise<"accepted" | "refused" | "unanswered">;
  /** `uploaded`: the instance does not come from an image, and to start puts the program in it. */
  link(
    access: Access,
    instance: string,
    resource: string,
    program: "installed" | "uploaded",
  ): SandboxLink;
  /** What `sh` runs inside the instance that constructs, all in one command. What it needs is in `/build/context`. It fails if any part of it fails. */
  readonly script: string;
  /** Keeps the files of the instance as `object`, a name that was never used. */
  save(
    access: Access,
    instance: string,
    object: string,
  ): Promise<
    | { readonly kind: "accepted" }
    | { readonly kind: "refused"; readonly cause: "limit" | "failure" }
    | { readonly kind: "unanswered" }
  >;
  /** `snapshot`: what `create` receives. */
  readObject(
    access: Access,
    object: string,
  ): Promise<
    | { readonly kind: "usable"; readonly snapshot: string }
    | { readonly kind: "not-yet" | "absent" | "failed" }
  >;
  /** Once, at the end. What is still on the way is cut. */
  close(): Promise<void>;
};
