import type { InstallationControl } from "../api/installation-control.ts";
import type { RecordsClosure } from "../api/records-closure.ts";
import type { Command, NotApplied, Waiting } from "../api/types.ts";
import { readState } from "../domain/situation.ts";
import type { Answer, Controls, InstallationFolder, TechnicalRecords } from "./ports.ts";
import { waitingFor } from "./work.ts";

type Closed = Awaited<ReturnType<InstallationControl["closeRecords"]>>;
type Refused = { readonly kind: "controller-running" } | NotApplied;

/** The mark that lets another Release archive these records. */
export function createRecordsClosing(deps: {
  /** By the name of the participant. */
  readonly recordsClosure: Readonly<Record<string, RecordsClosure>>;
  readonly folder: InstallationFolder;
  /** The path of `state.json`. */
  readonly stateFile: string;
  readonly controls: Controls;
  readonly records: TechnicalRecords;
  readonly mode: "controller" | "cli";
  readonly now: () => string;
}): {
  readonly acts: Pick<InstallationControl, "closeRecords" | "reopenRecords">;
  /** Since when the records are closed. */
  closedAt(): Promise<string | null>;
} {
  const { recordsClosure, folder, stateFile, controls, records, mode, now } = deps;

  async function state() {
    const found = readState(await folder.read(stateFile));
    // Who opened these records read it before: here, it is a defect.
    if (found.kind === "unreadable") throw new Error(`${stateFile}: ${found.reason}`);
    return found.state;
  }

  async function mark(closedAt: string | null) {
    const current = await state();
    if ((current.closedAt === null) === (closedAt === null)) return;
    await folder.write(stateFile, JSON.stringify({ ...current, closedAt }));
  }

  /** `work` marks before the receipt is kept: after a fall between the two, the same command finds the mark and answers the same. */
  async function act<A extends Answer>(
    name: string,
    { id, author }: Command,
    work: (at: string) => Promise<A>,
  ): Promise<A | Refused> {
    const receipt = { id, at: now(), author, act: name, input: {} };
    const known = records.received<A | Refused>(receipt);
    if (known) return known;
    if (Number.parseInt(id, 10) < controls.find().epoch) {
      return records.keep<Refused>(receipt, { kind: "stale-epoch" });
    }
    if (mode === "controller") {
      return records.keep<Refused>(receipt, { kind: "controller-running" });
    }
    return records.keep(receipt, await work(receipt.at));
  }

  return {
    acts: {
      closeRecords: ({ command }) =>
        act("close-records", command, async (at): Promise<Closed> => {
          const waiting: Waiting[] = [];
          const unpublished: string[] = [];
          for (const [participant, module] of Object.entries(recordsClosure)) {
            const answer = await module.check();
            waiting.push(...waitingFor(participant, answer));
            if (answer.kind === "nothing-pending") unpublished.push(...answer.unpublished);
          }
          if (waiting.length > 0) return { kind: "pending", waiting };

          await mark(at);
          return { kind: "closed", unpublished };
        }),
      reopenRecords: ({ command }) =>
        act("reopen-records", command, async () => {
          await mark(null);
          return { kind: "reopened" };
        }),
    },
    closedAt: async () => (await state()).closedAt,
  };
}
