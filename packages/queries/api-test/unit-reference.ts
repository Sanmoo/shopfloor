import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { UnitReference } from "../src/api/unit-reference.ts";

/** The Works of each ticket, from `w1`, with their units. */
export const sampleUnits = {
  /** The last one is open. */
  "acme/app#41": [
    "0f5c2a11-0000-4000-8000-000000000001",
    "7c2e1b90-0000-4000-8000-000000000002",
    "5b0c9d3e-0000-4000-8000-000000000003",
  ],
  /** All of them ended. */
  "acme/app#42": ["1a6d4c02-0000-4000-8000-000000000004", "2b7e5d13-0000-4000-8000-000000000005"],
  /** No Work began. */
  "acme/app#43": [],
} as const;

/** There are the tickets of `sampleUnits`, and `acme/app#44`, whose record is damaged. */
export type UnitReferenceSetup = {
  whole: () => UnitReference;
  /** Steering does not answer. */
  silent: () => UnitReference;
};

const answering =
  (ticket: string, cycle: number | null = null, unit?: string) =>
  async ({ whole }: UnitReferenceSetup) => {
    const answer = await whole().work({ ticket, cycle });
    if (answer.kind === "found") assert.equal(answer.unit, unit);
    return answer;
  };
const { "acme/app#41": open, "acme/app#42": ended } = sampleUnits;

export const unitReferenceContractTests = contractTests<UnitReference, UnitReferenceSetup>(
  "unit-reference",
  "provided",
  {
    work: {
      found: {
        "the one with that number": answering("acme/app#41", 1, open[0]),
        "without a number, the open one": answering("acme/app#41", null, open[2]),
        "without a number nor an open one, the last": answering("acme/app#42", null, ended[1]),
        "by the address": answering("https://github.com/acme/app/issues/42", 1, ended[0]),
      },
      "unknown-ticket": { "nobody saw it": answering("acme/app#99") },
      "unknown-cycle": { "it has no Work with that number": answering("acme/app#42", 3) },
      "no-work": { "none began": answering("acme/app#43") },
      unreadable: { "the record of the ticket is damaged": answering("acme/app#44", 1) },
      unavailable: {
        "Steering does not answer": async ({ silent }) =>
          silent().work({ ticket: "acme/app#41", cycle: null }),
      },
    },
  },
);

/** `tickets`: by the reference, the units of each one, from `w1`; the open Work is the last. `isSilent`: Steering does not answer. */
export type UnitReferenceControls = {
  tickets: Record<string, readonly string[] | "unreadable">;
  isSilent: boolean;
};

export function unitReferenceStandIn(): UnitReference & UnitReferenceControls {
  return {
    tickets: {},
    isSilent: false,
    async work({ ticket, cycle }) {
      if (this.isSilent) return { kind: "unavailable" };
      const reference = ticket
        .toLowerCase()
        .replace(/^https:\/\/github\.com\/(.+)\/issues\/(\d+)$/, "$1#$2");
      const units = this.tickets[reference];
      if (units === undefined) return { kind: "unknown-ticket" };
      if (units === "unreadable") return { kind: "unreadable" };
      const unit = cycle === null ? units.at(-1) : units[cycle - 1];
      if (unit !== undefined) return { kind: "found", unit };
      return { kind: cycle === null ? "no-work" : "unknown-cycle" };
    },
  };
}
