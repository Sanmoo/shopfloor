import type { Act, Limit, Reading } from "./command.ts";

/** What a person asks about something that a notice says. */
export type NoticeAct = Extract<
  Act,
  { readonly type: "resume-notice" | "limit-notice" | "discard-notice" }
>;
/** What a person asks of a Work that goes on. */
export type WorkAct =
  | { readonly type: "interrupt" | "resume" | "cancel" }
  | Extract<Act, { readonly type: "limit" }>
  | NoticeAct;
/** What a person asks about Works that may be over: none of them decides it. */
export type TicketAct =
  | Extract<Act, { readonly type: "discard-work" }>
  | { readonly type: "check" };

/** What may be lost, or was, as the team sees it. `commits`: ready to be shown. `dataMissing`: there may be more. */
export type Loss = {
  readonly commits: readonly string[];
  readonly dataMissing: boolean;
  /** A commit. null: nothing was saved. */
  readonly safePoint: string | null;
};

/** A loss that somebody accepted, with what they saw. `act`: the command that did it, and what Engineering knows it by. */
export type Discard = {
  readonly act: string;
  readonly episode: string;
  readonly by: string;
  readonly at: string;
  readonly loss: Loss;
};

/** What came of a command. `text`: ready to be shown. `next`: the whole line that goes on from a refusal. */
export type Reply =
  | { readonly kind: "accepted"; readonly text: string }
  | {
      readonly kind: "refused";
      readonly code: string;
      readonly text: string;
      readonly next: string | null;
    };

/** One thing that somebody else has to do. `id`: of the request, recorded before it goes out, and the same in every try. */
export type Task = { readonly id: string } & (
  | {
      readonly kind:
        | "grantAttempt"
        | "restartQueue"
        | "checkAgain"
        | "proceed"
        | "continueFromSafePoint";
    }
  /** `before`: the limit of the activity until now. */
  | ({ readonly kind: "setLimit"; readonly before: number } & Limit)
  /** To save what may be lost: with its run stopped because of it, or after the run. */
  | { readonly kind: "save-in-run"; readonly episode: string | null }
  | { readonly kind: "save-after-run"; readonly episode: string }
  /** To look once more for what was published, and nobody saw. */
  | { readonly kind: "look-again" }
  /** To read the file with the request of the Work. */
  | { readonly kind: "read-request" }
  /** To give up what the episode has. `code`: of what the team saw. null: it is to be shown first. */
  | { readonly kind: "discard"; readonly episode: string; readonly code: string | null }
);
/** What Engineering said before something was asked for. Another instant says that another try ended. */
export type Before = {
  /** The episode, or the effect. null: there is none. */
  readonly of: string | null;
  readonly triedAt: string | null;
  /** How many losses were known. */
  readonly losses: number;
  /** When it was taken. null: nobody answered yet. */
  readonly askedAt: string | null;
};
/** A command that somebody else has to carry out, one task at a time. */
export type Errand = {
  readonly kind: "errand";
  /** 1, of `a1`. */
  readonly notice: number;
  /** When the notice was opened. What was lost from then on is what it speaks of. */
  readonly since: string;
  /** false: it only changes a limit. */
  readonly resumes: boolean;
  /** Where it was found, and the causes that it takes away. null: in no stop. */
  readonly on: {
    readonly run: string;
    readonly stop: string;
    readonly causes: readonly string[];
  } | null;
  /** The ones that are not over, in order. */
  readonly tasks: readonly Task[];
  /** Only while the end of the first one is still to come. */
  readonly before: Before | null;
  /** Somebody did something because of it. */
  readonly hadEffect: boolean;
  /** What changed, as the team reads it. */
  readonly done: readonly string[];
  /** What was given up. null: nothing. */
  readonly loss: Loss | null;
};
/** To give up what a Work that is over still has. `episode`: null for the one that is open. */
export type WorkDiscard = {
  readonly kind: "discard-work";
  readonly unit: string;
  readonly cycle: number;
  readonly episode: string | null;
  readonly code: string | null;
};

/** One thing that stopped. Without a `line`, nobody knows yet what came of one more try. */
export type Checked =
  | { readonly line: string }
  /** What the ticket has to get. */
  | { readonly kind: "effect"; readonly effect: string; readonly name: string }
  | AskedAgain;
/** What Engineering tries again. `id`: of the request. `of`: an episode, or an effect. */
export type AskedAgain = {
  readonly kind: "save-after-run" | "look-again";
  readonly id: string;
  readonly unit: string;
  readonly cycle: number;
  readonly of: string;
  /** What was published, and nobody knows whether it got there. null: it is an episode. */
  readonly type: "branch" | "pull-request" | "comment" | "integration" | null;
  /** What Engineering said before it was asked. */
  readonly triedAt: string | null;
  readonly losses: number;
  readonly isAsked: boolean;
};
/** To try again, once, all that stopped. `items`: null until somebody looks for them. */
export type Check = {
  readonly kind: "check";
  readonly items: readonly Checked[] | null;
  /** The Installation was stopping: only what saves the work of an agent is tried. */
  readonly isInStop: boolean;
  /** Nothing more is tried, and somebody looks again at what it changed. */
  readonly isTold: boolean;
};
/** What others still have to carry out. */
export type Carried = Errand | WorkDiscard | Check;
/** `pending`: the Work took it, and only its end says what came of it. */
export type Answer = Reply | "pending" | Carried;

/** What the team gave to a ticket. */
export type Given = {
  /** Never used again. */
  readonly id: string;
  readonly by: string;
  readonly at: string;
  /** As it was written. */
  readonly text: string;
  readonly asks:
    | { readonly kind: "read"; readonly act: WorkAct | TicketAct }
    | Extract<Reading, { readonly kind: "out-of-range" }>;
  /** null: nobody decided it yet. */
  readonly answer: Answer | null;
};
export type Over = Given & { readonly answer: Reply };
