export const nobody = "someone@example.invalid";

const email = /[^\s"'<>(),;:\\@]+@[^\s"'<>(),;:\\@]+/;
const secrets = new Set<string>();

/** From now on, `clean` erases it, also as it is written inside a JSON. */
export function protect(secret: string): string {
  secrets.add(secret);
  secrets.add(JSON.stringify(secret).slice(1, -1));
  return secret;
}

/** Also what nobody asked for: GitHub puts in a repository a `temp_clone_token` that reads it. */
export function protectTokensOf(body: unknown): void {
  JSON.stringify(body, (key, value: unknown) => {
    if (key.endsWith("token") && typeof value === "string" && value !== "") protect(value);
    return value;
  });
}

export function clean(text: string): string {
  const withoutSecrets = [...secrets].reduce(
    (cleaned, secret) => cleaned.replaceAll(secret, "[secret]"),
    text,
  );
  return withoutSecrets.replaceAll(new RegExp(email, "g"), nobody);
}

/** Whether something that `clean` erases is still there. */
function isExposed(text: string): boolean {
  const rest = text.replaceAll(nobody, "");
  return email.test(rest) || [...secrets].some((secret) => rest.includes(secret));
}

/** By name, as it goes to a comment. */
const samples = new Map<string, string>();

export function keep(name: string, sample: object): void {
  const json = JSON.stringify(
    sample,
    (_key, value: unknown) => (typeof value === "string" ? clean(value) : value),
    2,
  );
  samples.set(name, `### \`${name}\`\n\n\`\`\`json\n${json}\n\`\`\`\n`);
}

export const isKept = (name: string): boolean => samples.has(name);

/** What GitHub takes in a comment. */
const longest = 65_536;

/** The bodies of the comments: the samples and, at the end, the report. Throws if one of them cannot be public. */
export function commentsWith(report: string): readonly string[] {
  const comments: string[] = [];
  for (const [name, text] of [...samples, ["resultado", clean(report)] as const]) {
    if (isExposed(text))
      throw new Error(`sobrou uma credencial ou um e-mail em ${name}: nada foi publicado`);
    if (text.length > longest) throw new Error(`${name} não cabe num comentário`);
    const last = comments.at(-1);
    if (last === undefined || name === "resultado" || last.length + text.length >= longest)
      comments.push(text);
    else comments[comments.length - 1] = `${last}\n${text}`;
  }
  return comments;
}
