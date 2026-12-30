/**
 * The adapter against the real Lizard: it creates sandboxes, which cost, and erases them. Only a person runs it, by
 * `npm run person -- 0.1`, which asks before.
 *
 * `node lizard.ts <folder>`, with the key in `LIZARD_API_KEY`. The folder has the compiled `factory-sandbox`, receives the
 * files of the run, and is erased at the end. The progress goes to stderr, and the result, in JSON, to stdout.
 * When stdin ends, as when who started it dies, and with Ctrl+C or `kill`, it stops and erases what it created.
 */
import { subscribe } from "node:diagnostics_channel";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { systemClock } from "@factory/shared/clock";
import { createLizard } from "../../src/adapters/lizard/provider.ts";
import { openAccount } from "./account.ts";
import { createSteps, type Measured, measures, Refuted, type Step } from "./steps.ts";

type Row = { readonly name: string; readonly result: string; readonly otherwise: string };

const clock = systemClock;
const interruption = new AbortController();
const { signal } = interruption;
const interrupt = () => interruption.abort(new Error("interrompido"));

const secrets = new Map<string, string>();
/** The longest first: one can be a piece of another. */
const clean = (text: string): string =>
  [...secrets]
    .toSorted(([a], [b]) => b.length - a.length)
    .reduce((cleaned, [secret, replacement]) => cleaned.replaceAll(secret, replacement), text);
const protect = (value: string, replacement: string) => {
  if (value !== "") secrets.set(value, replacement);
};
const say = (line: string) => process.stderr.write(`${clean(line)}\n`);

const measured = new Map<Measured, readonly string[]>();
const measure = (name: Measured, value: string) =>
  measured.set(name, [...(measured.get(name) ?? []), value]);

/** The adapter does not show this header, and it changes what the limit of one piece counts. */
function watchCompression(): void {
  subscribe("undici:request:headers", (message) => {
    const { request, response } = message as {
      request: { method: string; path: string };
      response: { headers: readonly Buffer[] };
    };
    if (request.method !== "GET" || !request.path.includes("/files?")) return;
    const headers = response.headers.map(String);
    const at = headers.findIndex((name) => name.toLowerCase() === "content-encoding");
    measure("compression", at === -1 ? "não vem" : `${headers[at + 1]}`);
  });
}

async function resultOf(step: Step): Promise<string> {
  const interrupted = new Promise<never>((_, reject) =>
    signal.addEventListener("abort", () => reject(signal.reason as Error)),
  );
  try {
    // The step that was cut goes on until its next call fails, and creates nothing more.
    const detail = await Promise.race([step.run(), interrupted]);
    return detail === "" ? "passou" : `passou: ${detail}`;
  } catch (error) {
    signal.throwIfAborted();
    return `${error instanceof Refuted ? "reprovou" : "falhou"}: ${(error as Error).message}`;
  }
}

async function run(key: string, folder: string): Promise<{ rows: Row[]; isClean: boolean }> {
  let last = "";
  const log = ({ reason }: Record<string, unknown>) => {
    last = String(reason);
  };
  const program = join(folder, "factory-sandbox");
  // Until the end of the process: it also takes to HTTP/1.1 what erases.
  const provider = createLizard({ clock, log, program });
  const account = await openAccount({ key, provider, clock, signal, say, protect });
  say("Apago o que sobrou de uma execução interrompida.");
  if (!(await account.cleanUp()))
    throw new Error("não consegui apagar tudo, e por isso não comecei os passos");

  const lastFailure = () => last;
  const steps = createSteps({ account, provider, clock, folder, program, lastFailure, measure });
  const rows: Row[] = [];
  let isClean = false;
  try {
    for (const step of steps) {
      signal.throwIfAborted();
      say(`- ${step.name}`);
      const result = clean(await resultOf(step));
      say(`  ${result}`);
      rows.push({ name: step.name, result, otherwise: "Corrige o adaptador, ou volta ao usuário" });
    }
  } finally {
    say("Apago tudo o que criei.");
    isClean = await account.cleanUp();
    if (isClean) say("Não sobrou nada.");
  }
  for (const [name, title] of Object.entries(measures)) {
    const values = measured.get(name as Measured) ?? ["não medi"];
    rows.push({ name: title, result: clean(values.join("; ")), otherwise: "Só informa" });
  }
  return { rows, isClean };
}

/** Whoever goes away, by any way, leaves the erasing to this process. */
function listen(): void {
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(name, interrupt);
  for (const name of ["end", "close", "error"] as const) process.stdin.on(name, interrupt);
  process.stdin.resume();
  // A defect of this script does not leave behind what it created either.
  process.on("uncaughtException", (error) => {
    say(`Defeito do roteiro: ${error.stack}`);
    interrupt();
  });
  for (const output of [process.stdout, process.stderr])
    output.on("error", () => {
      // Who read it is gone, and what is left to erase does not need it.
    });
}

async function main(key: string, folder: string): Promise<number> {
  try {
    const { rows, isClean } = await run(key, folder);
    signal.throwIfAborted();
    process.stdout.write(JSON.stringify({ rows, isClean }));
    return isClean && !rows.some(({ result }) => /^(reprovou|falhou)/.test(result)) ? 0 : 1;
  } catch (error) {
    if (signal.aborted) return 130;
    say(`Parou: ${(error as Error).message}`);
    return 1;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

const key = process.env["LIZARD_API_KEY"]?.trim();
const folder = process.argv[2];
if (!key || folder === undefined) {
  say("Quem roda isto é `npm run person -- 0.1`.");
  process.exit(1);
}
protect(key, "[secret]");
listen();
watchCompression();
// What an interruption left on the way would hold the process.
process.exit(await main(key, folder));
