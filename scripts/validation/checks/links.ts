import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { notRepositoryCode, type Check, type Context } from "../check.ts";
import type { Failure } from "../judge.ts";

export const links: Check = {
  name: "links",
  full: true,
  jobs(context) {
    if (context.mode === "fast") return [];
    return [{ name: "links", run: async () => ({ failures: brokenLinks(context) }) }];
  },
};

function brokenLinks({ root, files }: Context): readonly Failure[] {
  // Not the disk: a file that Git ignores is not there for who reads the repository.
  const existing = new Set(files);
  for (const file of files) {
    for (let folder = posix.dirname(file); folder !== "."; folder = posix.dirname(folder)) {
      existing.add(folder);
    }
  }
  return files
    .filter((file) => file.endsWith(".md"))
    .filter((file) => !notRepositoryCode.some((path) => file.startsWith(`${path}/`)))
    .flatMap((file) =>
      relativeLinks(readFileSync(join(root, file), "utf8")).flatMap(({ path, line }) => {
        const where = `${file}:${line}`;
        const decoded = decode(path);
        if (decoded === null) {
          return { where, reason: `o link aponta para ${path}, com um % solto` };
        }
        // A path that begins with a slash starts at the root of the repository, as in GitHub.
        const folder = decoded.startsWith("/") ? "." : posix.dirname(file);
        // Outside the root, it keeps the `..` at the beginning, and no file has it.
        const target = posix.join(folder, decoded).replace(/\/$/, "");
        if (target === "." || existing.has(target)) return [];
        return { where, reason: `o link aponta para ${target}, que não existe` };
      }),
    );
}

/** Null when a `%` does not begin the code of a character. */
function decode(path: string): string | null {
  try {
    return decodeURIComponent(path);
  } catch {
    // The only error it has, and who called tells where.
    return null;
  }
}

const fencedCode = /^([ \t]*)(`{3,}|~{3,})[^]*?(?:^[ \t]*\2[`~]*[ \t]*$|$(?![^]))/gm;
/** It does not go beyond its paragraph. */
const inlineCode = /(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[^])*?(?<!`)\1(?!`)/g;
/** The two places of an address: after the text of a link, and in the definition of a reference. */
const address =
  /(?:\]\(\s*|^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*)(?:<([^>\n]*)>|((?:[^\s()<]|\([^\s()]*\))+))/gm;

function relativeLinks(markdown: string): readonly { path: string; line: number }[] {
  // The lines stay where they were.
  const blank = (code: string) => code.replace(/[^\n]/g, " ");
  const text = markdown.replace(fencedCode, blank).replace(inlineCode, blank);
  return [...text.matchAll(address)].flatMap((match) => {
    const [path = ""] = (match[1] ?? match[2] ?? "").split(/[#?]/);
    // Empty: a part of the same file. With a scheme, or two slashes: another place.
    if (path === "" || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(path)) return [];
    return { path, line: text.slice(0, match.index).split("\n").length };
  });
}
