/** Who has to hear something of a Work. What each one is owed goes out in order, and holds nobody else. */
export const receivers = ["execution", "engineering", "resources", "ticket"] as const;
export type Receiver = (typeof receivers)[number];

export type Owed =
  /** The stop that opened with a passing cause may go on. `act` is the same in every try. */
  | {
      readonly to: "execution";
      readonly kind: "check-again";
      readonly run: string;
      readonly stop: string;
      readonly act: string;
    }
  /** The allocation that the run asked for. Until it answers, it may already be in use. */
  | {
      readonly to: "execution";
      readonly kind: "environment";
      readonly run: string;
      readonly need: string;
      readonly allocation: string;
    }
  /** Of a Work that has to end: it asked for it before, and nobody knows whether Engineering has the unit. */
  | { readonly to: "engineering"; readonly kind: "registration" }
  /** What the comment of the pull request says of the Work. The text is in the Work, as it is now. */
  | { readonly to: "engineering"; readonly kind: "block" }
  /** Engineering hears it first, and only then Execution is owed it. */
  | {
      readonly to: "engineering" | "execution";
      readonly kind: "unit-ended";
      readonly endedAt: string;
    }
  | { readonly to: "resources"; readonly kind: "end-allocation"; readonly allocation: string }
  /** It ended, or it was delivered after that. Which one is in the Work, as it is now. */
  | { readonly to: "ticket"; readonly kind: "outcome" };

/** `number`: never used again in the same Work. */
export type Debt = Owed & { readonly number: number };
/** `last`: the number of the newest one that there ever was. */
export type Debts = { readonly last: number; readonly queue: readonly Debt[] };

export const noDebts: Debts = { last: 0, queue: [] };

export function withDebt({ last, queue }: Debts, owed: Owed): Debts {
  const debt = { ...owed, number: last + 1 };
  const isOnlyLast = owed.kind === "outcome" || owed.kind === "block";
  const others = queue.filter(({ kind }) => !isOnlyLast || kind !== owed.kind);
  // Once Engineering hears that the unit ended, it takes no block.
  return {
    last: debt.number,
    queue: owed.kind === "block" ? [debt, ...others] : [...others, debt],
  };
}

/** Without what nobody has to hear any more, now that the current run is over: only of it may there be any. */
export const withoutCurrentRun = ({ last, queue }: Debts): Debts => ({
  last,
  queue: queue.filter(({ kind }) => kind !== "check-again" && kind !== "environment"),
});

/** Engineering has the unit: there is nothing else to find out. */
export const withoutRegistration = ({ last, queue }: Debts): Debts => ({
  last,
  queue: queue.filter(({ kind }) => kind !== "registration"),
});
