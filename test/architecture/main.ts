import { API } from "typescript/sync";
import { report } from "@factory/validation/failures";
import { repositoryFiles } from "@factory/validation/repository";
import { accusations } from "./limits.ts";
import { readTree } from "./tree.ts";

// Everything that the limits of the architecture refuse in the repository where it is called.
const root = process.cwd();
using api = new API();
const found = accusations(readTree(api, root, repositoryFiles(root)));
report(found.map(({ file, rule, reason }) => ({ where: file, reason: `${reason} (${rule})` })));
