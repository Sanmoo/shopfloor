import type { Refused, Unreachable } from "./types.ts";

/**
 * From the `ready` of `sandboxes.request` on, while a protection is open. Outside of it, `refused`. A sandbox that was
 * never created, and a value out of its range, are defects of who asks, and throw.
 */
export type SandboxOperation = {
  /**
   * Runs `argv`, without a shell, as the user of the image, and answers when it ends. `invocation` null: what the command leaves running ends with it;
   * with a value, it goes on until the sandbox ends. The caller makes `id`. The same `id` again never runs it twice, whatever fell in between: it waits for
   * the same command, or gives the same answer. `seconds`: 1 to 86 400, counted inside the sandbox. Each output keeps its last `maxOutputBytes` bytes,
   * at most 131 072; `omitted` counts the others. `lost`: it ran, or began to, and its answer is gone for good; after a fall of the server, nothing of it runs any more.
   */
  run(request: {
    readonly resource: string;
    readonly id: string;
    readonly invocation: string | null;
    readonly argv: readonly string[];
    readonly cwd: string;
    readonly seconds: number;
    readonly maxOutputBytes: number;
  }): Promise<
    | (Output & { readonly kind: "finished"; readonly exitCode: number })
    | (Output & { readonly kind: "timed-out" })
    | (Output & { readonly kind: "interrupted" })
    | { readonly kind: "not-started"; readonly detail: string }
    | { readonly kind: "lost" }
    | Unreachable
    | Refused
  >;
  /** `stopped`: the command `id`, and the processes of its session, do not run and will not: also when it had ended or never arrived. A late `run` of that `id` does not run: it answers `interrupted` if the command had not arrived, and otherwise the same answer as before, or `lost`. */
  interrupt(request: {
    readonly resource: string;
    readonly id: string;
  }): Promise<{ readonly kind: "stopped" } | Unreachable | Refused>;
  /** `maxBytes`: at most 8 MiB. */
  readFile(request: {
    readonly resource: string;
    readonly path: string;
    readonly maxBytes: number;
  }): Promise<
    { readonly kind: "read"; readonly content: Uint8Array } | NoFile | Unreachable | Refused
  >;
  /** Replaces the file at once, never by halves, and creates the folders. `content`: at most 1 MiB. */
  writeFile(request: {
    readonly resource: string;
    readonly path: string;
    readonly content: Uint8Array;
  }): Promise<{ readonly kind: "written" } | Denied | Unreachable | Refused>;
  /** `from` is lent until the answer. Any size. The file appears whole or not at all, with its content checked. Past `seconds`, 1 to 1 800, no call to the sandbox begins, and the answer is `unreachable`; one that had begun goes to its end, and to forget the transfer takes up to 30 seconds and one more call. Nothing appears later, unless the sandbox could not be told to forget it. */
  putFile(request: {
    readonly resource: string;
    readonly from: string;
    readonly to: string;
    readonly seconds: number;
  }): Promise<{ readonly kind: "put" } | Denied | Unreachable | Refused>;
  /** Writes `into`, a path that does not exist, in a folder of the caller. `seconds`: as in `putFile`. After another answer, `into` does not exist, also later. */
  takeFile(request: {
    readonly resource: string;
    readonly path: string;
    readonly into: string;
    readonly maxBytes: number;
    readonly seconds: number;
  }): Promise<{ readonly kind: "taken"; readonly bytes: number } | NoFile | Unreachable | Refused>;
  /**
   * Puts a folder inside, whole or not at all, in `/workspace/inputs/<name>`, which belongs to the user of the image. `name` is one path segment, unique in the sandbox;
   * the same `name` with the same `identity` gives the same path, without comparing the content; with another `identity`, `conflict`.
   * `from` is lent until the answer. Paths inside it have up to 1 024 characters. A link inside it is `denied`.
   */
  putContent(request: {
    readonly resource: string;
    readonly name: string;
    readonly identity: string;
    readonly from: string;
  }): Promise<
    | { readonly kind: "put"; readonly path: string }
    | { readonly kind: "conflict" }
    | Denied
    | Unreachable
    | Refused
  >;
};
export type Output = {
  readonly stdout: Uint8Array;
  readonly stderr: Uint8Array;
  readonly omittedStdout: number;
  readonly omittedStderr: number;
};
export type NoFile =
  | { readonly kind: "missing" | "not-a-file" }
  | { readonly kind: "too-large"; readonly bytes: number }
  | Denied;
/** The sandbox said no: permission, folder that is a file, no space there. `detail` is text of the system, in one line. */
export type Denied = { readonly kind: "denied"; readonly detail: string };
