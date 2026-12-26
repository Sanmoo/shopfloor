import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { PassThrough, Writable } from "node:stream";

/** The person in front of the script. */
export interface Terminal {
  readonly columns: number;
  /** Aborted by Ctrl+C. From then on, every question rejects with its reason. */
  readonly givenUp: AbortSignal;
  say(text: string): void;
  /** Shows the address and tries to open it in the browser. */
  open(page: string): void;
  ask(question: string): Promise<string>;
  /** Shows nothing of what is typed or pasted. */
  askSecret(question: string): Promise<string>;
  confirm(question: string): Promise<boolean>;
  /** Gives the terminal, in its usual mode, to a program that talks to the person by itself. */
  lend<T>(work: () => Promise<T>): Promise<T>;
}

type Keyboard = NodeJS.ReadableStream & { setRawMode(raw: boolean): unknown };
type Screen = NodeJS.WritableStream & { readonly columns?: number };

/** A paste may arrive in pieces, some milliseconds apart. */
const pasteGap = 250;

/**
 * Until its end, the terminal itself echoes nothing: a secret may also arrive between two questions. What is typed
 * only shows if the question shows it, and what nobody asked is lost.
 */
export function openTerminal(input: Keyboard, output: Screen): Terminal & Disposable {
  const abandonment = new AbortController();
  const giveUp = (): void => {
    abandonment.abort(new Error("a pessoa desistiu"));
  };
  let question: PassThrough | null = null;

  const receive = (keys: Buffer | string): void => {
    if (question) question.write(keys);
    else if (keys.includes("\u0003")) {
      if (abandonment.signal.aborted) process.exit(130);
      output.write("\nDesistindo ao fim do passo em curso. Ctrl+C de novo sai na hora.\n");
      giveUp();
    }
  };
  const take = (): void => {
    input.setRawMode(true);
    input.on("data", receive);
    input.resume();
  };
  const release = (): void => {
    input.off("data", receive);
    input.pause();
    input.setRawMode(false);
  };

  /** `gap` is how long it waits for more: a value cut by a line break must not pass for a whole one. */
  const readLine = async (echo: NodeJS.WritableStream, gap: number): Promise<string> => {
    abandonment.signal.throwIfAborted();
    const keys = new PassThrough();
    const reader = createInterface({ input: keys, output: echo, terminal: true, historySize: 0 });
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    let lines = 0;
    let end: NodeJS.Timeout | undefined;
    reader.on("SIGINT", () => {
      giveUp();
      reject(abandonment.signal.reason);
    });
    reader.on("close", () => {
      reject(new Error("a entrada foi fechada antes da resposta"));
    });
    reader.on("line", (line) => {
      lines += 1;
      if (lines > 1) return;
      end = setTimeout(() => {
        if (lines > 1 || reader.line !== "")
          reject(new Error("a resposta veio em mais de uma linha"));
        resolve(line.trim());
      }, gap);
    });
    keys.on("data", () => end?.refresh());
    question = keys;
    try {
      return await promise;
    } finally {
      question = null;
      clearTimeout(end);
      reader.close();
    }
  };

  const say = (text: string): void => {
    output.write(`${text}\n`);
  };
  const ask = (text: string): Promise<string> => {
    output.write(`${text}: `);
    return readLine(output, 0);
  };
  take();
  return {
    get columns() {
      return output.columns ?? 0;
    },
    givenUp: abandonment.signal,
    say,
    open: (page) => {
      say(`Página: ${page}`);
      spawn("xdg-open", [page], { stdio: "ignore", detached: true })
        .on("error", () => {
          // Without a browser to open, the address above is enough.
        })
        .unref();
    },
    ask,
    askSecret: async (text) => {
      output.write(`${text} (não aparece na tela): `);
      const nowhere = new Writable({
        write: (_chunk, _encoding, written) => {
          written();
        },
      });
      try {
        return await readLine(nowhere, pasteGap);
      } finally {
        output.write("\n");
      }
    },
    confirm: async (text) => /^s(im)?$/i.test(await ask(`${text} [s/N]`)),
    lend: async (work) => {
      release();
      // In the usual mode, Ctrl+C reaches both programs. This one still has something to say.
      process.on("SIGINT", giveUp);
      try {
        return await work();
      } finally {
        process.off("SIGINT", giveUp);
        take();
      }
    },
    [Symbol.dispose]: release,
  };
}
