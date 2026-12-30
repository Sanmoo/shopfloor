import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

/** The person left a question with Ctrl+C or Ctrl+D. */
export class GaveUp extends Error {}

/** How long a question waits for the rest of a paste: a value cut by a line break must not pass for a whole one. */
const pasteGap = 250;

export function ask(question: string): Promise<string> {
  return readLine(`${question}: `, process.stdout);
}

/** Shows nothing of what is typed or pasted. When the signal aborts, the question goes away, as if given up. */
export async function askSecret(question: string, signal?: AbortSignal): Promise<string> {
  process.stdout.write(`${question} (não aparece na tela): `);
  const nowhere = new Writable({
    write: (_chunk, _encoding, written) => {
      written();
    },
  });
  try {
    return await readLine("", nowhere, signal);
  } finally {
    console.log();
  }
}

export async function confirm(question: string): Promise<boolean> {
  return /^s(im)?$/i.test(await ask(`${question} [s/N]`));
}

/** Shows the address and tries to open it in the browser. */
export function openPage(page: string): void {
  console.log(`Página: ${page}`);
  spawn("xdg-open", [page], { stdio: "ignore", detached: true })
    .on("error", () => {
      // Without a browser to open, the address above is enough.
    })
    .unref();
}

function readLine(
  prompt: string,
  output: NodeJS.WritableStream,
  signal?: AbortSignal,
): Promise<string> {
  const reader = createInterface({
    input: process.stdin,
    output,
    prompt,
    terminal: true,
    historySize: 0,
    ...(signal && { signal }),
  });
  return new Promise((resolve, reject) => {
    let lines = 0;
    reader.on("line", (line) => {
      lines += 1;
      if (lines > 1) return;
      setTimeout(() => {
        if (lines > 1 || reader.line !== "")
          reject(new Error("a resposta veio em mais de uma linha"));
        resolve(line.trim());
        reader.close();
      }, pasteGap);
    });
    reader.on("close", () => {
      reject(new GaveUp());
    });
    reader.prompt();
  });
}
