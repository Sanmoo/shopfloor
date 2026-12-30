import type { ContractItem } from "../api/types.ts";

/**
 * What the Factory asks of its program inside one sandbox. What comes back is data of the sandbox, where
 * the agent runs. An answer that does not have its form is a defect, and throws.
 */
export type SandboxLink = {
  /** If the server already runs, nothing changes. */
  start(): Promise<{ readonly kind: "started" } | Unreachable>;
  /** `resource`: the identity that the server was started with. `running`: the Docker of the image is not up yet. */
  hello(): Promise<
    | { readonly kind: "ready"; readonly version: string; readonly resource: string | null }
    | { readonly kind: "running" }
    | Unreachable
  >;
  /**
   * Answers when the command ends. The same `id` never runs twice. `invocation` null: what the command leaves running ends with it.
   */
  run(
    command: {
      readonly id: string;
      readonly invocation: string | null;
      readonly argv: readonly string[];
      readonly cwd: string;
      readonly seconds: number;
      readonly maxOutputBytes: number;
    },
    goesOn?: GoesOn,
  ): Promise<
    | (Outputs & { readonly kind: "finished"; readonly exitCode: number })
    | (Outputs & { readonly kind: "timed-out" | "interrupted" })
    | { readonly kind: "not-started"; readonly detail: string }
    | { readonly kind: "lost" }
    | Unreachable
  >;
  interrupt(id: string): Promise<{ readonly kind: "stopped" } | Unreachable>;
  /** `maxBytes`: up to 256 KiB. */
  read(file: {
    readonly path: string;
    readonly maxBytes: number;
  }): Promise<{ readonly kind: "read"; readonly content: Uint8Array } | NoFile | Unreachable>;
  /** `content`: up to 1 MiB. */
  write(file: {
    readonly path: string;
    readonly content: Uint8Array;
  }): Promise<{ readonly kind: "written" } | Denied | Unreachable>;
  /** Puts the file `from`, of this machine, in `path`. */
  place(file: Transfer): Promise<Placed>;
  /** Makes the folder `path` with what is in the tar `from`. If `path` exists, it stays as it is. */
  unpack(folder: Transfer): Promise<Placed>;
  /** Writes `into`, a path of this machine that does not exist. After another answer, it still does not. */
  take(file: {
    readonly path: string;
    readonly into: string;
    readonly maxBytes: number;
    readonly seconds: number;
  }): Promise<{ readonly kind: "taken"; readonly bytes: number } | NoFile | Unreachable>;
  /** The report of the environment contract. */
  verify(
    limit: { readonly seconds: number },
    goesOn?: GoesOn,
  ): Promise<{ readonly kind: "report"; readonly items: readonly ContractItem[] } | Unreachable>;
};

/**
 * Whether who asked still wants the answer. It is asked before each call to the program, which answers in up to 50 seconds.
 * After a no, the answer is `unreachable`, and the work goes on there: only the end of the sandbox stops it.
 */
export type GoesOn = () => Promise<boolean>;

/**
 * Past `seconds` no call begins, and the answer is `unreachable`. One that had begun goes to its end, and
 * to forget what was on the way takes up to 30 seconds and one more call. If the sandbox does not hear
 * that, the file may still appear.
 */
export type Transfer = { readonly from: string; readonly path: string; readonly seconds: number };
export type Placed = { readonly kind: "placed" } | Denied | Unreachable;
/** Each output has only its end. `omitted` counts the bytes before it. */
export type Outputs = {
  readonly stdout: Uint8Array;
  readonly stderr: Uint8Array;
  readonly omittedStdout: number;
  readonly omittedStderr: number;
};
export type NoFile =
  | { readonly kind: "missing" | "not-a-file" }
  | { readonly kind: "too-large"; readonly bytes: number }
  | Denied;
export type Denied = { readonly kind: "denied"; readonly detail: string };
/** What was asked may or may not have been done, or may still be going on. `detail`: the last failure. */
export type Unreachable = { readonly kind: "unreachable"; readonly detail: string };
