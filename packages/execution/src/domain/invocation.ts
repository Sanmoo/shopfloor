import type { EndCause, Fact, Position, Risk, StopDetails } from "../api/types.ts";
import type { Profile } from "./process.ts";
import type { ModelOfAccount } from "./quota.ts";

/** The processes of an invocation. `boot`: of the machine, when they were read. */
export type ProcessIdentity = {
  readonly boot: string;
  readonly processes: readonly { readonly pid: number; readonly startedAt: string }[];
};

/** `to`: null while it is open. `markedAt`: until when its time is already in what the occurrence spent. */
export type Turn = { readonly from: string; readonly to: string | null; readonly markedAt: string };

export type FailureCategory = "transient" | "quota" | "credits" | "request" | "unknown";

/** Why the agent did not get the access that it needs. `next-profile`: only the credential of its model is not there. `agent`: whose queue of models it is. */
export type AccessRefusal =
  | { readonly kind: "next-profile"; readonly agent: string }
  | { readonly kind: "impeded"; readonly fact: Fact; readonly resource: StopDetails };

/** Why what the agent delivered is refused. `fact`: what the team reads. */
export type RefusedDelivery =
  | { readonly cause: "output-rejected" | "integrity-lost"; readonly fact: Fact }
  | { readonly cause: "not-preserved"; readonly risk: Risk };

/** Why an invocation has to end, and since when. The first one stays. */
export type RequiredEnd =
  | {
      readonly at: string;
      readonly cause: Exclude<
        EndCause,
        | "not-started"
        | "provider-failed"
        | "delegate-quota"
        | "sandbox-lost"
        | RefusedDelivery["cause"]
      >;
    }
  | ({ readonly at: string } & RefusedDelivery)
  /** `failsAttempt`: false when the inspection found it, and only what was delivered there does not count. */
  | { readonly at: string; readonly cause: "sandbox-lost"; readonly failsAttempt?: false }
  /** `agent`: whose queue of models it is. */
  | {
      readonly at: string;
      readonly cause: "provider-failed";
      readonly agent: string;
      readonly category: FailureCategory;
    }
  /** `queue`: the identity that it had for this invocation. `models`: the ones of it without quota. */
  | {
      readonly at: string;
      readonly cause: "delegate-quota";
      readonly agent: string;
      readonly queue: string;
      readonly models: readonly ModelOfAccount[];
    }
  /** `failsAttempt`: false when it was the Factory that gave up starting it. */
  | {
      readonly at: string;
      readonly cause: "not-started";
      readonly failsAttempt: boolean;
      readonly refusal?: AccessRefusal;
    };

/** `session`: the identity that Pi gave it. null: no message says it. `digest`: the SHA-256 of the kept file. */
export type KeptSession = { readonly session: string | null; readonly digest: string };

/** It is here before its agent begins. */
export type Delegation = {
  /** Unique in its invocation. */
  readonly id: string;
  readonly agent: string;
  /** The last one with which it ran. null: none was used yet. */
  readonly profile: Profile | null;
  readonly from: string;
  readonly to: string | null;
  /** null: it goes on. */
  readonly outcome: "completed" | "failed" | "interrupted" | null;
  /** Filled in at the end of the invocation. null: it left none. */
  readonly session: KeptSession | null;
};

export type Invocation = {
  readonly id: string;
  readonly position: Position;
  readonly attempt: number;
  /** The resource where its tools act. */
  readonly sandbox: string;
  /** The one with which it runs. */
  readonly profile: Profile;
  readonly beganAt: string;
  /** null: the process did not say yet that it is ready. */
  readonly process: ProcessIdentity | null;
  /** Each one is here before it is asked for. */
  readonly grants: readonly string[];
  readonly turns: readonly Turn[];
  /** null: nobody asked it to end. */
  readonly end: RequiredEnd | null;
  /** When the machine proved that the process, and all that it started, ended. */
  readonly goneAt: string | null;
  /** When it was also proved that no tool of the Factory owes it an answer, its sessions were kept and its grants ended. */
  readonly endedAt: string | null;
  /** Its commands in the sandbox. `abandoned`: nothing proved that they stopped, and only the end of the sandbox stops them. */
  readonly commands: "unproven" | "stopped" | "abandoned";
  /** The conversation it left, by the identity that Pi gave it. The occurrence has the file. */
  readonly session: string | null;
  /** In the order in which they began. */
  readonly delegations: readonly Delegation[];
  /** Filled in at the end. */
  readonly calls: readonly { readonly tool: string; readonly count: number }[];
};

/** Whether something of its end is still to be proved. */
export const isCeasing = ({ endedAt, commands }: Invocation): boolean =>
  endedAt === null || commands === "unproven";
