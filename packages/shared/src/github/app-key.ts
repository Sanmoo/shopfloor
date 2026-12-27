import { sign } from "node:crypto";
import { basename } from "node:path";
import { readPrivateFile, type PrivateFile } from "../files/index.ts";
import { notDone, type NotDone } from "./reply.ts";

export type App = { readonly appId: number; readonly privateKeyPath: string };

export const keyFile = ({ privateKeyPath }: App) => `credentials/${basename(privateKeyPath)}`;

/** The token with which the App proves its identity, to ask for the one that the requests use. */
function signedBy(appId: number, key: string, now: number): string {
  // GitHub accepts at most 10 minutes. The minute before is for a clock ahead of its own.
  const claims = { iat: now - 60, exp: now + 9 * 60, iss: String(appId) };
  const content = [{ alg: "RS256", typ: "JWT" }, claims]
    .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
    .join(".");
  return `${content}.${sign("RSA-SHA256", Buffer.from(content), key).toString("base64url")}`;
}

function problemOf(file: Exclude<PrivateFile, { kind: "read" }>): string {
  if (file.kind === "missing") return "o arquivo não existe";
  if (file.kind === "not-private") return "o arquivo está aberto a outros usuários";
  return file.reason;
}

/** Reads the file now. `now` is in seconds since 1970. */
export async function signIn(app: App, now: number): Promise<{ value: string } | NotDone> {
  const file = await readPrivateFile(app.privateKeyPath);
  let problem: string;
  if (file.kind === "read") {
    try {
      return { value: signedBy(app.appId, file.content, now) };
    } catch (error) {
      // OpenSSL says what is wrong with the format, and never shows the content.
      problem = (error as Error).message;
    }
  } else {
    problem = problemOf(file);
  }
  return notDone(
    "credential-missing",
    `A chave do GitHub App não pode ser lida: ${problem}. Corrija \`${keyFile(app)}\`.`,
  );
}
