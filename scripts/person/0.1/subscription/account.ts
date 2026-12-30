import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { createSamples } from "../../samples.ts";
import { accountFile, credentialFile } from "./login.ts";

type Fields = Readonly<Record<string, unknown>>;

/** Nothing when it has another form. The reason stays out: it would repeat what the file has. */
function fieldsOf(path: string, name: string): Fields | undefined {
  try {
    const fields = (JSON.parse(readFileSync(path, "utf8")) as Fields)[name];
    return typeof fields === "object" && fields !== null ? (fields as Fields) : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps the account of the login in that folder out of the screen and of the issue. */
export function hideAccount(folder: string) {
  const samples = createSamples();

  /** False when we do not know all that there is to hide. */
  function protectLogin(): boolean {
    const credential = fieldsOf(join(folder, credentialFile), "claudeAiOauth");
    const account = fieldsOf(join(folder, accountFile), "oauthAccount");
    for (const [name, value] of Object.entries({ ...account, ...credential }))
      // A shorter one, like the plan, would also be found inside our own words.
      if (
        typeof value === "string" &&
        value.length >= (/^(display|full|organization)Name$/.test(name) ? 3 : 8)
      )
        samples.protect(value);
    return typeof credential?.["accessToken"] === "string" && account !== undefined;
  }

  return {
    samples,
    /** What the model, Claude Code or Anthropic said, in a line that only goes to the screen. */
    lineOf: (text: string): string => {
      // Every time: a renewal changes the values.
      if (!protectLogin())
        return "  Veio um texto com o motivo. Não o mostro: não sei o que há nele sobre a sua conta.";
      const cleaned = samples
        .clean(stripVTControlCharacters(text))
        // Also one that came cut.
        .replaceAll(/sk-ant-[\w-]*/g, "[secret]");
      return `  Só aqui na tela, e não na issue: ${cleaned.trim().slice(-2000)}`;
    },
  };
}
