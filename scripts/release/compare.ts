import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { contents, type Lockfile } from "./contents.ts";
import { differences } from "./differences.ts";
import { archive, dist, files, repository, version } from "./release.ts";

const listed = execFileSync("tar", ["-tzf", join(dist, archive)], {
  encoding: "utf8",
  maxBuffer: Infinity,
});
const lockfile = JSON.parse(
  readFileSync(join(repository, "package-lock.json"), "utf8"),
) as Lockfile;
const paths = listed.trimEnd().split("\n");
const { missing, extra } = differences({ paths, version }, { files, lockfile }, contents);

for (const item of missing) console.error(`Falta: ${item}`);
for (const item of extra) console.error(`Sobra: ${item}`);
if (missing.length + extra.length > 0) process.exit(1);
console.log(`dist/${archive} tem o que a lista diz, e nada mais.`);
