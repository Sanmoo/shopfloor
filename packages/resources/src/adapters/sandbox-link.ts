import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, rm } from "node:fs/promises";
import type { Clock } from "@factory/shared/clock";
import { delay, type Series } from "@factory/shared/retry";
import { z } from "zod";
import type {
  GoesOn,
  Placed,
  SandboxLink,
  Transfer,
  Unreachable,
} from "../application/sandbox-link.ts";
import { parseReply, replies, running } from "./sandbox-replies.ts";
import type { SandboxTransport } from "./sandbox-transport.ts";

const contact: Series = { steps: [1, 5, 15], afterwards: null };
/** Linux takes up to 128 KiB in one variable. */
const maxVariableBytes = 96 * 1024;
const placedPieceBytes = 32 * 1024 * 1024;
const takenPieceBytes = 8 * 1024 * 1024;
/** What the server still has, past the time of a command, to end it and answer. */
const graceSeconds = 300;

/** Null: the work goes on. */
const orRunning = <Reply>(form: z.ZodType<Reply>) => z.union([running.transform(() => null), form]);

const always: GoesOn = async () => true;

const tooMuch = "the sandbox answered more than was asked";

class NoContact extends Error {}
class Changed extends NoContact {}

async function answered<Answer>(work: () => Promise<Answer>): Promise<Answer | Unreachable> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof NoContact) return { kind: "unreachable", detail: error.message };
    throw error;
  }
}

/** To repeat is always to send the same request: the server knows the work by its identity, and does it once. */
export function createSandboxLink(transport: SandboxTransport, clock: Clock): SandboxLink {
  const after = (seconds: number) => clock.elapsed() + seconds * 1000;

  async function call<Answer>(
    work: () => Promise<Answer>,
    end = Infinity,
    goesOn = always,
  ): Promise<Answer> {
    let last = "the time ended";
    for (let failures = 0; ; failures++) {
      if (clock.elapsed() >= end) throw new NoContact(last);
      if (!(await goesOn())) throw new NoContact("nobody waits for the answer any more");
      try {
        return await work();
      } catch (error) {
        last = (error as Error).message;
        const seconds = delay(contact, failures);
        if (seconds === null) throw new NoContact(last);
        await clock.sleep(seconds * 1000);
      }
    }
  }

  async function ask<Reply>(
    form: z.ZodType<Reply>,
    request: object,
    end?: number,
    waitSeconds?: number,
    goesOn?: GoesOn,
  ): Promise<Reply> {
    const text = JSON.stringify(request);
    const isLarge = Buffer.byteLength(text) > maxVariableBytes;
    const answer = await call(
      async () => {
        if (!isLarge) return await transport.exchange({ text }, waitSeconds);
        // The program removes the file when it reads it, and a late call would take the one of the next.
        const name = `requests/${randomUUID()}`;
        await transport.write(name, Buffer.from(text));
        return await transport.exchange({ name }, waitSeconds);
      },
      end,
      goesOn,
    );
    return parseReply(form, answer);
  }

  async function wait<Reply>(
    form: z.ZodType<Reply>,
    request: object,
    end: number,
    goesOn?: GoesOn,
  ): Promise<Reply> {
    for (let waitSeconds = 20; ; waitSeconds = 50) {
      const next = after(waitSeconds);
      const reply = await ask(
        orRunning(form),
        { ...request, waitSeconds },
        end,
        waitSeconds,
        goesOn,
      );
      if (reply !== null) return reply;
      // The server takes this long to say it. A forged one could say it at once, forever.
      await clock.sleep(Math.max(0, next - clock.elapsed()));
    }
  }

  /** At the end the server, if this reaches it, forgets the transfer: nothing of it goes on, and a late request does nothing. */
  async function attempt<Answer>(work: (transfer: string) => Promise<Answer>): Promise<Answer> {
    const transfer = randomUUID();
    try {
      return await work(transfer);
    } finally {
      // What matters is the answer of the work. The pieces that stay behind end with the sandbox.
      await ask(replies.forget, { op: "forget", transfer }, after(30)).catch(() => undefined);
    }
  }

  async function twice<Answer>(work: (transfer: string) => Promise<Answer>): Promise<Answer> {
    try {
      return await attempt(work);
    } catch (error) {
      if (!(error instanceof Changed)) throw error;
      return await attempt(work);
    }
  }

  const put = (op: "place" | "unpack", { from, path, seconds }: Transfer): Promise<Placed> => {
    const end = after(seconds);
    return answered(() =>
      twice(async (transfer) => {
        const hash = createHash("sha256");
        let bytes = 0;
        let pieces = 0;
        const content = createReadStream(from, { highWaterMark: placedPieceBytes });
        for await (const piece of content as AsyncIterable<Buffer>) {
          hash.update(piece);
          bytes += piece.length;
          const name = `${transfer}/${pieces++}`;
          await call(() => transport.write(name, piece), end);
        }
        const request = { op, transfer, path, bytes, sha256: hash.digest("hex") };
        const reply = await wait(replies.put, request, end);
        if (reply.kind === "mismatch") throw new Changed("the content changed on the way");
        return reply;
      }),
    );
  };

  /** Brings the pieces of a file that the server has split. */
  async function join(
    split: { transfer: string; pieces: number; bytes: number; sha256: string },
    into: string,
    end: number,
  ): Promise<void> {
    const hash = createHash("sha256");
    let bytes = 0;
    let isWhole = false;
    await using file = await open(into, "wx", 0o600);
    await using _partial = {
      async [Symbol.asyncDispose]() {
        if (!isWhole) await rm(into);
      },
    };
    for (let n = 0; n < split.pieces; n++) {
      const name = `${split.transfer}/${n}`;
      const piece = await call(() => transport.read(name, takenPieceBytes), end);
      hash.update(piece);
      bytes += piece.length;
      await file.appendFile(piece);
    }
    isWhole = bytes === split.bytes && hash.digest("hex") === split.sha256;
    if (!isWhole) throw new Changed("the content changed on the way");
  }

  return {
    start: () =>
      answered(async () => {
        await call(() => transport.start());
        return { kind: "started" };
      }),
    hello: () => answered(() => ask(replies.hello, { op: "hello" })),
    run: ({ id, invocation, argv, cwd, seconds, maxOutputBytes }, goesOn) =>
      answered(async () => {
        const group = { group: invocation ?? id, single: invocation === null };
        const request = { op: "run", id, ...group, argv, cwd, seconds, maxOutputBytes };
        const reply = await wait(replies.run, request, after(seconds + graceSeconds), goesOn);
        const longest = "stdout" in reply ? Math.max(reply.stdout.length, reply.stderr.length) : 0;
        if (longest > maxOutputBytes) throw new Error(tooMuch);
        return reply;
      }),
    interrupt: (id) => answered(() => ask(replies.interrupt, { op: "interrupt", id })),
    read: ({ path, maxBytes }) =>
      answered(async () => {
        const reply = await ask(replies.read, { op: "read", path, maxBytes });
        if (reply.kind === "read" && reply.content.length > maxBytes) throw new Error(tooMuch);
        return reply;
      }),
    write: ({ path, content }) =>
      answered(() => ask(replies.write, { op: "write", path, content: content.toBase64() })),
    place: (file) => put("place", file),
    unpack: (folder) => put("unpack", folder),
    take({ path, into, maxBytes, seconds }) {
      const end = after(seconds);
      return answered(() =>
        twice(async (transfer) => {
          const request = { op: "split", transfer, path, maxBytes, pieceBytes: takenPieceBytes };
          const reply = await wait(replies.split, request, end);
          if (reply.kind !== "split") return reply;
          const { bytes, pieces } = reply;
          if (bytes > maxBytes || pieces !== Math.ceil(bytes / takenPieceBytes))
            throw new Error(tooMuch);
          await join({ transfer, ...reply }, into, end);
          return { kind: "taken", bytes };
        }),
      );
    },
    verify: ({ seconds }, goesOn) =>
      answered(() => wait(replies.verify, { op: "verify" }, after(seconds), goesOn)),
  };
}
