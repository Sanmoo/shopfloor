// node acceptance/open-records.ts <arquivo> <pasta nova> < <arquivo da chave>
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { text } from "node:stream/consumers";
import { decrypt } from "./records.ts";

const [file, folder] = process.argv.slice(2);
if (file === undefined || folder === undefined) {
  console.error("Diga o arquivo e uma pasta nova, e passe a chave pela entrada.");
  process.exit(2);
}
// The key does not go in an argument, which the whole machine sees.
const key = await text(process.stdin);
const content = readFileSync(file);
let records: Buffer;
try {
  records = decrypt(content, key);
} catch {
  console.error("Não abri: a chave é outra, ou o arquivo não está inteiro.");
  process.exit(1);
}
// It must not exist: nothing there is written over.
mkdirSync(folder, { mode: 0o700 });
execFileSync("tar", ["-xz", "--no-same-owner", "-C", folder], { input: records });
console.log(`Aberto em ${folder}.`);
