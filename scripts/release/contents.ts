import { dirname, join, matchesGlob } from "node:path";

export type Contents = Readonly<
  Record<"copied" | "notCopied" | "made" | "packagesLeftOut", readonly string[]>
>;

/** Everything that goes in a Release, under `releases/<version>/`. Each item is a glob. */
export const contents: Contents = {
  /** From the repository, to the same place. */
  copied: [
    "LICENSE",
    "package.json",
    "package-lock.json",
    ".npmrc",
    "packages/*/package.json",
    "packages/*/src/**",
    "model-definition/**",
  ],
  notCopied: [
    "packages/shared/src/{controlled-clock,contract-tests,github-fake,scenarios}/**",
    // The program goes compiled. The module reads the contract, which is part of what identifies an image.
    "packages/resources/src/adapters/sandbox-program/!(contract.json){,/**}",
  ],
  made: ["factory.mjs", "release.json", "sandbox-program/linux-amd64/factory-sandbox"],
  /** Names of packages that the parts need in production, and that the archive must not have. The team installs them. */
  packagesLeftOut: ["@anthropic-ai/claude-agent-sdk*"],
};

const matches = (path: string, globs: readonly string[]) =>
  globs.some((glob) => matchesGlob(path, glob));

export const copiedFrom = (files: readonly string[], { copied, notCopied }: Contents) =>
  files.filter((path) => matches(path, copied) && !matches(path, notCopied));

type Dependencies = Readonly<Record<string, string>>;
type Installed = {
  readonly version?: string;
  readonly dependencies?: Dependencies;
  readonly optionalDependencies?: Dependencies;
  readonly peerDependencies?: Dependencies;
};
/** Of each place, like `packages/cli` or `node_modules/zod`. */
export type Lockfile = { readonly packages: Readonly<Record<string, Installed>> };

/** Where Node finds `name` from `place`. undefined: an optional one, which nobody installed. */
function placeOf(name: string, place: string, { packages }: Lockfile): string | undefined {
  for (let folder = place; ; folder = dirname(folder)) {
    const found = join(folder, "node_modules", name);
    if (found in packages) return found;
    if (folder === ".") return undefined;
  }
}

/** `name@version` of each package that the parts need to run. The scripts of the repository also have theirs, which stay out. */
export function packagesFrom(lockfile: Lockfile, { packagesLeftOut }: Contents): string[] {
  const parts = Object.keys(lockfile.packages).filter((place) => matchesGlob(place, "packages/*"));
  const places = new Set(parts);
  // It also goes through what enters on the way.
  for (const place of places) {
    const { dependencies, optionalDependencies, peerDependencies } = lockfile.packages[place]!;
    const needed = { ...dependencies, ...optionalDependencies, ...peerDependencies };
    for (const name of Object.keys(needed)) {
      const found = placeOf(name, place, lockfile);
      if (found !== undefined) places.add(found);
    }
  }
  return [...places].flatMap((place) => {
    const name = place.split("node_modules/").at(-1)!;
    // Without a version, it is the link to a part.
    const { version } = lockfile.packages[place]!;
    const isOut = parts.includes(place) || version === undefined || matches(name, packagesLeftOut);
    return isOut ? [] : [`${name}@${version}`];
  });
}
