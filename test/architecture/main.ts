import { readFileSync } from "node:fs";
import { API } from "typescript/sync";
import { accusations } from "./limits.ts";
import { readTree } from "./tree.ts";

/** A repository, and the files of it to look at, by paths from its root. */
type Site = { readonly root: string; readonly files: readonly string[] };

// Called with a JSON file: a list of sites. It writes the accusations of each one, in the same
// order, also in JSON. It exits with zero even when there are some: another code is a defect here.
const [list] = process.argv.slice(2);
if (list === undefined) throw new Error("no list of sites");
const sites: readonly Site[] = JSON.parse(readFileSync(list, "utf8"));
using api = new API();
const found = sites.map(({ root, files }) => accusations(readTree(api, root, files)));
process.stdout.write(JSON.stringify(found));
