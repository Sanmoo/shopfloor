import type { TicketEffect } from "./ticket-situation.ts";
import type { Fact, TicketRef } from "./types.ts";
import type { WorkStep } from "./work-situation.ts";

export type SteeringFailures = {
  /** What stopped by itself or broke. Computed now: nothing here is kept apart. */
  list(): Promise<{
    readonly kind: "read";
    /** Defects that the work loop is repeating. The fields are the ones of `Failure`, of `shared/work-loop`. */
    readonly failures: readonly {
      readonly object: string;
      readonly operation: string;
      readonly times: number;
      readonly firstAt: string;
      readonly nextAt: string;
      readonly message: string;
      readonly exhausted: boolean;
    }[];
    /** Steps of a Work with five failures in a row or more, and every step stopped by a conflict of identity. */
    readonly steps: readonly {
      readonly ticket: TicketRef;
      readonly unit: string;
      readonly step: WorkStep;
      readonly since: string;
      readonly fact: Fact;
    }[];
    /** Effects without an answer after every check, or refused for good. */
    readonly effects: readonly (TicketEffect & { readonly ticket: TicketRef })[];
    /**
     * Damaged records. `what`: «o Ticket `acme/app#41`», «o Trabalho w1 de `acme/app#41`» or, until that Work is over, «as leituras do Trabalho w1 de
     * `acme/app#41`». `units`: in a ticket, all its Works, because without the ticket nobody would find them; in the others, the one it is of.
     */
    readonly unreadable: readonly {
      readonly what: string;
      readonly id: string;
      readonly units: readonly string[];
    }[];
  }>;
};
