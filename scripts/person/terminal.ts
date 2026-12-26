import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

/** The person in front of the script. */
export interface Terminal {
  say(text: string): void;
  /** Shows the address and tries to open it in the browser. */
  open(page: string): void;
  ask(question: string): Promise<string>;
  /** Shows nothing of what is typed or pasted. */
  askSecret(question: string): Promise<string>;
  confirm(question: string): Promise<boolean>;
}

export function openTerminal(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
): Terminal {
  const say = (text: string): void => {
    output.write(`${text}\n`);
  };
  const ask = (question: string): Promise<string> => {
    output.write(`${question}: `);
    return readLine(input, output);
  };
  return {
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
    askSecret: async (question) => {
      output.write(`${question} (não aparece na tela): `);
      const nowhere = new Writable({
        write: (_chunk, _encoding, written) => {
          written();
        },
      });
      try {
        return await readLine(input, nowhere);
      } finally {
        output.write("\n");
      }
    },
    confirm: async (question) => /^s(im)?$/i.test(await ask(`${question} [s/N]`)),
  };
}

/** Raw mode turns off the echo of the terminal itself; what is typed only shows if `echo` shows it. */
function readLine(input: NodeJS.ReadableStream, echo: NodeJS.WritableStream): Promise<string> {
  const reader = createInterface({ input, output: echo, terminal: true, historySize: 0 });
  return new Promise((resolve, reject) => {
    let lines = 0;
    reader.on("SIGINT", () => {
      reader.close();
      process.exit(130);
    });
    reader.on("close", () => {
      reject(new Error("a entrada foi fechada antes da resposta"));
    });
    reader.on("line", (line) => {
      lines += 1;
      if (lines > 1) return;
      // The rest of a paste arrives in the same turn: a value cut by a line break must not pass for a whole one.
      setImmediate(() => {
        if (lines > 1 || reader.line !== "")
          reject(new Error("a resposta veio em mais de uma linha"));
        resolve(line.trim());
        reader.close();
      });
    });
  });
}
