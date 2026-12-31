import { execFileSync } from "node:child_process";
import { releasesOf } from "./github.ts";
import { lastOf } from "./publication.ts";

// Before a publication: says which Release is the last one, and refuses if there is no new commit since then.
const repository = process.env["REPOSITORY"];
if (!repository) throw new Error("falta REPOSITORY");

const last = lastOf(releasesOf(repository));
if (last !== "") {
  const range = `refs/tags/${last}..HEAD`;
  const commits = execFileSync("git", ["rev-list", "--count", range], { encoding: "utf8" });
  if (commits.trim() === "0") {
    console.error(`Não há commit novo desde ${last}: não há o que publicar.`);
    process.exit(1);
  }
}
console.log(last);
