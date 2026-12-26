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
        // A path that begins with a slash starts at the root of the repository, as in GitHub.
        const target = posix.resolve("/", posix.dirname(file), path).slice(1);
        if (target === "" || existing.has(target)) return [];
        return { where: `${file}:${line}`, reason: `o link aponta para ${target}, que não existe` };
      }),
    );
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
    return { path: decodeURIComponent(path), line: text.slice(0, match.index).split("\n").length };
  });
}
