import { z } from "zod";

// The largest one, with two full outputs in base64, has 350 KiB.
const maxReplyBytes = 512 * 1024;

const count = z.int().nonnegative();
const bytes = z.base64().transform((text) => Uint8Array.fromBase64(text));
const outputs = { stdout: bytes, stderr: bytes, omittedStdout: count, omittedStderr: count };
const text = z.string().nullable();
const is = <Kind extends string>(...kinds: Kind[]) => z.object({ kind: z.enum(kinds) });
/** Text of the sandbox, that people and agents read. */
export const oneLine = (text: string): string =>
  text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .trim()
    .slice(0, 500);
const detail = z.string().transform(oneLine);
const denied = z.object({ kind: z.literal("denied"), detail });
const tooLarge = z.object({ kind: z.literal("too-large"), bytes: count });

export const running = is("running");
const error = z.object({ kind: z.literal("error"), detail: z.string() });

/** What each request answers. Any of them also answers `error`; one that waits, also `running`. */
export const replies = {
  hello: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("ready"), version: z.string(), resource: text }),
    running,
  ]),
  run: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("finished"), exitCode: count, ...outputs }),
    z.object({ kind: z.enum(["timed-out", "interrupted"]), ...outputs }),
    z.object({ kind: z.literal("not-started"), detail }),
    is("lost"),
  ]),
  interrupt: is("stopped"),
  read: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("read"), content: bytes }),
    is("missing", "not-a-file"),
    tooLarge,
    denied,
  ]),
  write: z.discriminatedUnion("kind", [is("written"), denied]),
  put: z.discriminatedUnion("kind", [is("placed"), is("mismatch"), denied]),
  split: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("split"), pieces: count, bytes: count, sha256: z.string() }),
    is("missing", "not-a-file"),
    tooLarge,
    denied,
  ]),
  forget: is("forgotten"),
  verify: z.object({
    kind: z.literal("report"),
    items: z
      .array(
        z.object({
          id: z.string(),
          state: z.enum(["met", "missing", "outdated", "failed"]),
          found: text,
          required: z.string(),
          detail: text,
        }),
      )
      .min(1),
  }),
};

/** Throws in `error`, which is a defect of the Factory, and in what does not have the form of an answer. */
export function parseReply<Reply>(form: z.ZodType<Reply>, text: string): Reply {
  if (text.length > maxReplyBytes) throw new Error("the sandbox answered too much");
  const reply: unknown = JSON.parse(text);
  const failure = error.safeParse(reply);
  if (failure.success)
    throw new Error(`the program of the sandbox: ${failure.data.detail.slice(0, 500)}`);
  const parsed = form.safeParse(reply);
  if (parsed.success) return parsed.data;
  // Only the first problem: a forged answer may have as many as it wants.
  throw new Error(`the sandbox answered out of form: ${parsed.error.issues[0]?.message}`);
}
