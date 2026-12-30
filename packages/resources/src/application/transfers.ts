import type { Denied } from "../api/sandbox-operation.ts";

/** The folder of this machine through which passes what comes out of a sandbox, and what has to be made to go in. */
export type Transfers = {
  /** Lends a path that does not exist. After `work`, nothing is there. */
  using<Answer>(work: (path: string) => Promise<Answer>): Promise<Answer>;
  read(path: string): Promise<Uint8Array>;
  /** Shows the file as `into`, whole and on disk. Throws if there is something there. */
  deliver(path: string, into: string): Promise<void>;
  /** Writes in `path` a tar with what the folder `from` has. `denied`: something there is not a folder nor a file. */
  pack(from: string, path: string): Promise<{ readonly kind: "packed" } | Denied>;
};
