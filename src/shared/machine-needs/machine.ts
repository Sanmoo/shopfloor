import { spawnSync } from "node:child_process";

export type Piece = "user-namespaces" | "bubblewrap" | "git-2.31";

/** What the program wrote, or null when it is absent or fails. */
export type Run = (program: string, args: readonly string[]) => string | null;

export const run: Run = (program, args) => {
  // An absent program does not throw: it comes back without a status.
  const { status, stdout } = spawnSync(program, args, { encoding: "utf8" });
  return status === 0 ? stdout : null;
};

const probes: Readonly<Record<Piece, (run: Run) => boolean>> = {
  "user-namespaces": (run) =>
    run("unshare", ["--user", "--map-auto", "--map-root-user", "true"]) !== null,
  bubblewrap: (run) =>
    run("bwrap", ["--unshare-user", "--unshare-pid", "--ro-bind", "/", "/", "true"]) !== null,
  "git-2.31": (run) =>
    run("/opt/git-2.31.8/bin/git", ["--version"])?.trim() === "git version 2.31.8",
};

export function machineNeeds(run: Run) {
  const missing = (pieces: readonly Piece[]) => pieces.filter((piece) => !probes[piece](run));
  return {
    needs: (...pieces: readonly Piece[]): { skip?: string } => {
      const absent = missing(pieces);
      return absent.length === 0 ? {} : { skip: `missing: ${absent.join(", ")}` };
    },
    missingPieces: (): readonly Piece[] => missing(Object.keys(probes) as Piece[]),
  };
}
