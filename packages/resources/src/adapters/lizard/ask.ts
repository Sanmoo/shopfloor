import type { Clock } from "@factory/shared/clock";
import { describe } from "@factory/shared/log";
import { type ConnectionOpts, LizardError } from "@lizard-build/sdk";
import type { z } from "zod";

/** `unanswered`: it may have been done. In the others, nothing was. */
type Kind = "key" | "limit" | "failure" | "invalid" | "unanswered";

/** The message has all that the SDK said, in one line and without the key. */
export class LizardFailure extends Error {
  readonly kind: Kind;
  constructor(kind: Kind, message: string) {
    super(message);
    this.kind = kind;
  }
}

const planCode =
  /^(SANDBOX_(LIMIT_REACHED|RATE_LIMITED|SIZE_NOT_ALLOWED)|WORKSPACE_(SANDBOX|USAGE)_LIMIT|ACCOUNT_SNAPSHOTS_NOT_ALLOWED|TRIAL_.+)$/;

const kinds = new Map<number | undefined, Kind>([
  [400, "invalid"],
  [401, "key"],
  [402, "limit"],
  [409, "failure"],
  [422, "invalid"],
  [429, "limit"],
]);

function kindOf(error: unknown): Kind {
  if (!(error instanceof LizardError)) return "unanswered";
  if (error.status === 403) return planCode.test(error.code ?? "") ? "limit" : "failure";
  return kinds.get(error.status) ?? "unanswered";
}

/** The messages, the fields and the causes: the SDK may repeat the key in any of them. */
function textOf(error: unknown): string {
  // It quotes a piece of the answer, and there may be a token in it.
  if (error instanceof SyntaxError) return "the answer is not JSON";
  if (!(error instanceof Error)) return String(error);
  const fields = Object.entries(error)
    // In an error of `undici`, `data` is a piece of the answer too.
    .filter(([name, value]) => name !== "data" && ["string", "number"].includes(typeof value))
    .map(([name, value]) => `${name}: ${value}`);
  const causes = error.cause === undefined ? [] : [textOf(error.cause)];
  return [error.message, ...fields, ...causes].join("; ");
}

/**
 * One call to Lizard. The SDK does not let almost anything be cancelled: past `seconds`, what comes is ignored.
 * It only throws `LizardFailure`.
 */
export type Ask = <Answer>(
  key: string,
  seconds: number,
  work: (connection: ConnectionOpts) => Promise<Answer>,
) => Promise<Answer>;

export function createAsk(clock: Clock, apiUrl: string): Ask {
  return async (fileContent, seconds, work) => {
    // An editor leaves a line break at the end of the file.
    const apiKey = fileContent.trim();
    // Without a key, the SDK would look for another one in the environment and in the home folder.
    if (apiKey === "") throw new LizardFailure("key", "the key is empty");
    const ended = new AbortController();
    const deadline = async () => {
      await clock.sleep(seconds * 1000, ended.signal);
      throw new Error(`no answer in ${seconds} seconds`);
    };
    try {
      return await Promise.race([work({ apiKey, apiUrl }), deadline()]);
    } catch (error) {
      const text = textOf(error).replaceAll(apiKey, "[secret]");
      throw new LizardFailure(kindOf(error), describe(text));
    } finally {
      ended.abort();
    }
  };
}

/** Throws without what came: there may be a token in it. */
export function parsed<Answer>(form: z.ZodType<Answer>, answer: unknown): Answer {
  const { success, data, error } = form.safeParse(answer);
  if (success) return data;
  const [issue] = error.issues;
  throw new Error(`an answer out of form: ${issue?.path.join(".")}: ${issue?.message}`);
}
