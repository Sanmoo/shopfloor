import { relative } from "node:path/posix";
import { type Contents, copiedFrom, type Lockfile, packagesFrom } from "./contents.ts";

/** Where npm puts a package. After the version comes a code of 22 characters. */
const store = /^node_modules\/\.store\/((?:@[^/]+\/)?[^/]+)-[\w-]{22}\//;
/** What npm leaves around the packages: its own list, and the links of each part. */
const ofNpm =
  /^(node_modules\/\.package-lock\.json|packages\/[^/]+\/node_modules\/((@[^/]+|\.bin)\/)?[^/]+)$/;

/** Between an archive and the list of what goes in it. A package counts as one item. */
export function differences(
  { paths, version }: { readonly paths: readonly string[]; readonly version: string },
  repository: { readonly files: readonly string[]; readonly lockfile: Lockfile },
  contents: Contents,
): { missing: string[]; extra: string[] } {
  const folder = `releases/${version}`;
  const found = new Set(
    paths
      .filter((path) => !path.endsWith("/"))
      .map((path) => relative(folder, path))
      .filter((path) => !ofNpm.test(path))
      .map((path) => store.exec(path)?.[1] ?? path),
  );
  const expected = new Set([
    ...contents.made,
    ...copiedFrom(repository.files, contents),
    ...packagesFrom(repository.lockfile, contents),
  ]);
  return {
    missing: [...expected.difference(found)],
    extra: [...found.difference(expected)],
  };
}
