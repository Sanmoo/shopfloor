import type { Act, Reading } from "./command.ts";

/** What a person asks of a whole Work. The other acts are about something that the Factory showed. */
export type WorkAct =
  | { readonly type: "interrupt" | "resume" | "cancel" }
  | Extract<Act, { readonly type: "limit" }>;

/** What came of a command. `text`: ready to be shown. `next`: the whole line that goes on from a refusal. */
export type Reply =
  | { readonly kind: "accepted"; readonly text: string }
  | {
      readonly kind: "refused";
      readonly code: string;
      readonly text: string;
      readonly next: string | null;
    };

/** `pending`: the Work took it, and only its end says what came of it. */
export type Answer = Reply | "pending";

/** What the team gave to a ticket. */
export type Given = {
  /** Never used again. */
  readonly id: string;
  readonly by: string;
  readonly at: string;
  /** As it was written. */
  readonly text: string;
  readonly asks:
    | { readonly kind: "read"; readonly act: WorkAct }
    | Extract<Reading, { readonly kind: "out-of-range" }>;
  /** null: nobody decided it yet. */
  readonly answer: Answer | null;
};
export type Over = Given & { readonly answer: Reply };
