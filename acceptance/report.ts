import { appendFileSync } from "node:fs";
import { inspect } from "node:util";
import { diary } from "./machine.ts";

/**
 * Anyone reads the log of the job. So `message` is written by the script, and has no credential and nothing that a
 * program or a service answered: that is the `detail`, which only goes to the diary.
 */
export class Failure extends Error {
  readonly detail: string;

  constructor(message: string, detail = "") {
    super(message);
    this.detail = detail;
  }
}

/** The diary only leaves the machine encrypted. */
export function note(text: string): void {
  appendFileSync(diary, `${new Date().toISOString()} ${text}\n`, { mode: 0o600 });
}

/** In the log of the job, for anyone to read. */
export function say(text: string): void {
  console.log(text);
  note(text);
}

/** Of an error that is not ours, not even the message: nobody knows what it has. */
export const messageOf = (error: unknown): string =>
  error instanceof Failure ? error.message : "um erro inesperado, que está nos registros cifrados";

export const detailOf = (error: unknown): string =>
  error instanceof Failure ? `${error.stack}\n${error.detail}` : inspect(error);

function fail(error: unknown): never {
  console.error(`::error::${messageOf(error)}`);
  note(detailOf(error));
  process.exit(1);
}

/** Runs a whole program. Node never shows an error by itself, because it would show everything in it. */
export async function conduct(work: () => Promise<void>): Promise<never> {
  process.on("uncaughtException", fail);
  try {
    await work();
  } catch (error) {
    fail(error);
  }
  // What a wait gave up on may still be open.
  process.exit();
}
