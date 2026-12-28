/** Whose records are in `records/`. `file`: from the root. */
export type Situation =
  | { readonly kind: "no-records" }
  | { readonly kind: "own" }
  | { readonly kind: "own-closed"; readonly closedAt: string }
  | { readonly kind: "other-closed"; readonly release: string; readonly archiveAs: string }
  | { readonly kind: "other-open"; readonly release: string }
  | { readonly kind: "unreadable"; readonly file: string; readonly reason: string };

/** What came of reading a file. `reason`: without a full stop, because it goes in the middle of a sentence. */
export type FileReading =
  | { readonly kind: "read"; readonly content: Uint8Array }
  | { readonly kind: "missing"; readonly reason: string }
  | { readonly kind: "unreadable"; readonly reason: string };

/** `records/state.json`. It stays the same until 1.0, so that a Release recognizes the records of any other. */
type State = {
  readonly format: 1;
  readonly release: string;
  readonly createdAt: string;
  readonly closedAt: string | null;
};

export const stateFile = "records/state.json";

/** The content of `state.json` in new records. */
export function newState(release: string, createdAt: string): string {
  return JSON.stringify({ format: 1, release, createdAt, closedAt: null } satisfies State);
}

function isState(value: unknown): value is State {
  const { format, release, createdAt, closedAt } = (value ?? {}) as Partial<State>;
  return (
    format === 1 &&
    typeof release === "string" &&
    typeof createdAt === "string" &&
    (closedAt === null || typeof closedAt === "string")
  );
}

function parse(content: Uint8Array): unknown {
  try {
    // The Factory only writes ASCII there: each byte is a character.
    return JSON.parse(String.fromCharCode(...content));
  } catch {
    // It is not a state either, and that is what the team is told.
    return null;
  }
}

/** `found`: what came of reading `state.json`. */
export function readState(
  found: FileReading,
):
  | { readonly kind: "read"; readonly state: State }
  | { readonly kind: "unreadable"; readonly reason: string } {
  if (found.kind !== "read") return { kind: "unreadable", reason: found.reason };
  const state = parse(found.content);
  return isState(state)
    ? { kind: "read", state }
    : { kind: "unreadable", reason: "o conteúdo dele não tem a forma esperada" };
}

/** `found` null: there is no `records/`. */
export function situationOf(found: FileReading | null, release: string): Situation {
  if (found === null) return { kind: "no-records" };
  const reading = readState(found);
  if (reading.kind === "unreadable") return { ...reading, file: stateFile };

  const { state } = reading;
  const { closedAt } = state;
  if (state.release === release) {
    return closedAt === null ? { kind: "own" } : { kind: "own-closed", closedAt };
  }
  if (closedAt === null) return { kind: "other-open", release: state.release };
  const archiveAs = `${state.release}-${state.createdAt}`;
  return { kind: "other-closed", release: state.release, archiveAs };
}
