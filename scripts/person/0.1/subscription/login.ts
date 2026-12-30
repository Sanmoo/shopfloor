import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { askSecret } from "../../terminal.ts";

/** Where Claude Code keeps the login, and what it knows about the account. Its documentation does not say it. */
export const credentialFile = ".credentials.json";
export const accountFile = ".claude.json";

const standard = join(homedir(), ".claude");
/** The folder of the login that the person always uses. Nothing here opens what is inside. */
const usual = process.env["CLAUDE_CONFIG_DIR"] ?? standard;

/** The size of the login that the person always uses, and the instant in which it changed. Empty without one. */
export function usualLogin(): string {
  const stat = statSync(join(usual, credentialFile), { throwIfNoEntry: false });
  return stat === undefined ? "" : `${stat.size} ${stat.mtimeMs}`;
}

/** Without the variables that would take Claude Code to a login of the person. */
export const envFor = (folder: string): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(ANTHROPIC_|CLAUDE)/.test(name)),
  ),
  CLAUDE_CONFIG_DIR: folder,
});

/** For `bwrap`. The variable is not enough: Claude Code still looks for some files in the standard folders. */
function withoutUsualLogin(): string[] {
  const readOnly = [usual, standard, join(homedir(), ".config/anthropic")];
  const hidden = [
    join(usual, credentialFile),
    join(standard, credentialFile),
    join(usual, accountFile),
    join(homedir(), accountFile),
  ];
  // It would create the ones that do not exist, and it does not mount over a link.
  const real = (paths: readonly string[]) =>
    paths.filter((path) => existsSync(path)).map((path) => realpathSync(path));
  return [
    ...real(readOnly).flatMap((path) => ["--ro-bind", path, path]),
    ...real(hidden).flatMap((path) => ["--ro-bind", "/dev/null", path]),
  ];
}

/** The person signs in, in the browser. The login only stays in that folder. */
export async function logIn(folder: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  console.log("Abro o login.");
  const isolation = ["--dev-bind", "/", "/", ...withoutUsualLogin(), "--die-with-parent", "--"];
  const child = spawn("/usr/bin/bwrap", [...isolation, "claude", "auth", "login"], {
    env: envFor(folder),
    // Out of the terminal: what it says can have the e-mail, and it would show the code that the person pastes.
    detached: true,
  });
  let page: string | undefined;
  const stop = (): void => {
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
    // At first, the program does not die with `bwrap` yet: kill the group. Later it does, and the group may have the
    // browser of the person.
    process.kill(page === undefined ? -child.pid : child.pid, "SIGKILL");
  };
  signal.addEventListener("abort", stop);
  const over = new AbortController();
  const ended = once(child, "exit").finally(() => {
    over.abort();
  });
  child.stdin.on("error", () => {
    // It is gone, and the exit code tells what happened.
  });
  child.stderr.resume();
  try {
    page = await Promise.race([pageIn(child.stdout), ended.then(() => undefined)]);
    if (page !== undefined) {
      console.log(`
Entre no navegador, com a conta da assinatura, e autorize. Se ele não abrir sozinho, abra este endereço:

${page}

Se a página disser que deu certo, não faça nada aqui: o roteiro continua sozinho. Se ela mostrar um código, cole-o.`);
      const code = await askCode(over.signal);
      if (code !== undefined) child.stdin.write(`${code}\n`);
    }
    const [exitCode] = await ended;
    signal.throwIfAborted();
    if (exitCode !== 0)
      // What it said stays out: nobody knows yet what to erase from it.
      throw new Error(
        `o login não terminou: \`claude auth login\` saiu com código ${exitCode}. Nada foi gasto. Confira a rede, se a conta tem a assinatura e, se colou um código, se ele foi inteiro. Depois, rode de novo`,
      );
  } finally {
    stop();
    signal.removeEventListener("abort", stop);
    // The browser may keep them open, and this process would wait for it.
    child.stdout.destroy();
    child.stderr.destroy();
  }
  console.log("Entrou.");
}

/** The first address that it prints. */
function pageIn(output: NodeJS.ReadableStream): Promise<string> {
  let text = "";
  return new Promise((resolve) => {
    output.on("data", (chunk: Buffer) => {
      text += chunk.toString();
      // It is only whole when something comes after it. It can come as a link of the terminal.
      const page = /https:\/\/[^\s\p{Cc}]+(?=[\s\p{Cc}])/u.exec(text)?.[0];
      if (page !== undefined) resolve(page);
    });
  });
}

/** Nothing when the login ends without it. */
async function askCode(over: AbortSignal): Promise<string | undefined> {
  try {
    for (;;) {
      const code = await askSecret("O código, só se a página mostrar um", over);
      if (/^[^\s#]+#[^\s#]+$/.test(code)) return code;
      console.log("O código tem duas partes, com um # no meio: copie-o inteiro.");
    }
  } catch (error) {
    if (over.aborted) return undefined;
    throw error;
  }
}
