/** `text` is ready to be shown to the team. */
export type Fact = { readonly code: string; readonly text: string };

/** A name that comes from outside, inside a sentence: one line, and it does not end the code around it. */
const quoted = (name: string) => `\`${name.replaceAll("`", "").slice(0, 200)}\``;

export const targetMissing = (branch: string): Fact => ({
  code: "target-missing",
  text: `a branch ${quoted(branch)} não existe`,
});
export const noAccess: Fact = {
  code: "no-access",
  text: "a Factory não tem acesso ao repositório",
};
export const copyFailed: Fact = {
  code: "copy-failed",
  text: "não foi possível copiar o repositório para a Instalação",
};
