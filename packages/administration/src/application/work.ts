import { urgent } from "@factory/shared/retry";
import type { InstallationChanges } from "../api/installation-changes.ts";
import type { RecordsClosure } from "../api/records-closure.ts";
import type { SafeStop } from "../api/safe-stop.ts";
import type { Waiting } from "../api/types.ts";
import { confirmStop } from "../domain/control.ts";
import type { Controls, Operation, TechnicalRecords } from "./ports.ts";

type Answer = Awaited<ReturnType<SafeStop["check"]>>;

/** The object of the loop that tells one participant. */
export const noticeTo = (participant: string): string => `changes/${participant}`;

/** Nothing for who has nothing left to do. `answer` undefined: it did not answer. */
export function waitingFor(
  participant: string,
  answer: Answer | Awaited<ReturnType<RecordsClosure["check"]>> | undefined,
): readonly Waiting[] {
  switch (answer?.kind) {
    case undefined:
      return [{ participant, answer: "not-asked", items: [], reason: null }];
    case "pending":
      return [{ participant, answer: "pending", items: answer.items, reason: null }];
    case "inconclusive":
      return [{ participant, answer: "inconclusive", items: [], reason: answer.reason }];
    case "confirmed":
    case "nothing-pending":
      return [];
  }
}

/** What the loop does: tells each participant of a change, and confirms the stop. */
export function createWork(deps: {
  /** Both by the name of the participant. */
  readonly installationChanges: Readonly<Record<string, InstallationChanges>>;
  readonly safeStop: Readonly<Record<string, SafeStop>>;
  readonly controls: Controls;
  readonly records: TechnicalRecords;
  readonly now: () => string;
  readonly exit: (result: "confirmed") => void;
}): {
  objects(): readonly string[];
  plan(object: string): { readonly due: readonly Operation[] };
  /** Who did not confirm the stop yet. */
  waiting(): readonly Waiting[];
} {
  const { installationChanges, safeStop, controls, records, now, exit } = deps;
  /** What each participant said last of this stop. */
  const answers = new Map<string, Answer>();
  const waiting = () =>
    Object.keys(safeStop).flatMap((participant) =>
      waitingFor(participant, answers.get(participant)),
    );

  function announce(participant: string, changes: InstallationChanges): readonly Operation[] {
    const change = records.lastChange();
    if (records.noted(participant) === change) return [];
    const run = async () => {
      await changes.changed();
      // There may be another change since: this one is the change that was answered.
      records.note(participant, change);
    };
    // The stop only asks who answered, so what holds a notice holds the stop too.
    return [{ name: "announce", mark: String(change), series: urgent, run }];
  }

  function confirm(): readonly Operation[] {
    const { stop, stopChange } = controls.find();
    if (stop !== "stopping") return [];

    async function ask([participant, module]: readonly [string, SafeStop]) {
      // Who does not know about the stop may still begin something after saying that nothing is left.
      if (records.noted(participant) < stopChange!) return;
      answers.set(participant, await module.check());
    }
    async function run() {
      // A confirmation only holds together with the others of the same round.
      for (const [participant, { kind }] of answers) {
        if (kind === "confirmed") answers.delete(participant);
      }
      const asked = await Promise.allSettled(Object.entries(safeStop).map(ask));
      const errors = asked.flatMap((result) =>
        result.status === "rejected" ? [result.reason as unknown] : [],
      );
      if (errors.length > 0) {
        throw errors.reduce(
          (first, other) => new SuppressedError(other, first, "more than one module failed"),
        );
      }
      if (waiting().length > 0) return { waitSeconds: 2 };

      const at = now();
      controls.update((current) => ({
        aggregate: confirmStop(current, at),
        answer: { kind: "confirmed" },
        records: [{ kind: "forget", object: "stop" }],
      }));
      exit("confirmed");
    }
    return [{ name: "confirm", mark: String(stopChange), series: urgent, run }];
  }

  const plans = new Map<string, () => readonly Operation[]>([
    ...Object.entries(installationChanges).map(
      ([participant, changes]) =>
        [noticeTo(participant), () => announce(participant, changes)] as const,
    ),
    ["stop", confirm],
  ]);
  return {
    objects: () => [...plans.keys()],
    plan: (object) => ({ due: plans.get(object)!() }),
    waiting,
  };
}
