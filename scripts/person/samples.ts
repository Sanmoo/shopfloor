export const nobody = "someone@example.invalid";

/** It only starts where a word does: from every letter, a body of half a megabyte would take hours. */
const email = /(?<![^\s"'<>(),;:\\@])[^\s"'<>(),;:\\@]+@[^\s"'<>(),;:\\@]+/;

/** What GitHub takes in a comment. */
const longest = 65_536;

/** What goes to the comments of one public issue, and the values that must not go there. */
export function createSamples() {
  /** Each value, and what goes in its place. */
  const secrets = new Map<string, string>();
  /** By name. Each one is only written at the end, when every value to erase is known. */
  const samples = new Map<string, object>();

  /** From now on, `clean` erases it, also as it is written inside a JSON. */
  const protect = (secret: string, replacement = "[secret]"): string => {
    secrets.set(secret, replacement);
    secrets.set(JSON.stringify(secret).slice(1, -1), replacement);
    return secret;
  };

  const clean = (text: string): string => {
    // The longest first: one can be a piece of another.
    const withoutSecrets = [...secrets]
      .toSorted(([a], [b]) => b.length - a.length)
      .reduce((cleaned, [secret, replacement]) => cleaned.replaceAll(secret, replacement), text);
    return withoutSecrets.replaceAll(new RegExp(email, "g"), nobody);
  };

  /** Throws if something that `clean` erases is still there. */
  const expectClean = (name: string, text: string): void => {
    const rest = text.replaceAll(nobody, "");
    if (email.test(rest) || [...secrets.keys()].some((secret) => rest.includes(secret)))
      throw new Error(`sobrou uma credencial ou um e-mail em ${name}: nada foi publicado`);
  };

  const write = (name: string, sample: object): string => {
    const json = JSON.stringify(
      sample,
      (_key, value: unknown) => (typeof value === "string" ? clean(value) : value),
      2,
    );
    return `### \`${name}\`\n\n\`\`\`json\n${json}\n\`\`\`\n`;
  };

  return {
    protect,
    clean,
    expectClean,

    keep: (name: string, sample: object): void => {
      samples.set(name, sample);
    },

    /** What to erase stays known. */
    forget: (): void => {
      samples.clear();
    },

    isKept: (name: string): boolean => samples.has(name),

    /** The bodies of the comments: the samples and, at the end, the report. Throws if one of them cannot be public. */
    commentsWith: (report: string): readonly string[] => {
      const written = [...samples].map(([name, sample]) => [name, write(name, sample)] as const);
      const comments: string[] = [];
      for (const [name, text] of [...written, ["resultado", clean(report)] as const]) {
        expectClean(name, text);
        if (text.length > longest) throw new Error(`${name} não cabe num comentário`);
        const last = comments.at(-1);
        if (last === undefined || name === "resultado" || last.length + text.length >= longest)
          comments.push(text);
        else comments[comments.length - 1] = `${last}\n${text}`;
      }
      return comments;
    },
  };
}

export type Samples = ReturnType<typeof createSamples>;
