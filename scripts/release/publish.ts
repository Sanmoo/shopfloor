import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ask, releasesOf } from "./github.ts";
import { decide } from "./publication.ts";
import { archive, dist, version } from "./release.ts";

const { REPOSITORY, TAG, COMMIT, SHA256, LAST } = process.env;
// LAST is empty before the first Release.
if (!REPOSITORY || !TAG || !COMMIT || !SHA256 || LAST === undefined)
  throw new Error("faltam REPOSITORY, TAG, COMMIT, SHA256 ou LAST");

const sums = `${SHA256}  ${archive}\n`;
/** What `build` made, and the SHA-256 of each one. */
const built = [
  { name: archive, sha256: SHA256 },
  { name: `${archive}.sha256`, sha256: hash("sha256", sums) },
];
for (const { name, sha256 } of built)
  if (hash("sha256", readFileSync(join(dist, name))) !== sha256)
    refuse(
      `dist/${name} não é o que o job \`build\` guardou. Nada foi publicado: peça a publicação de novo.`,
    );

const tags = ask<{ ref: string; object: { sha: string } }[]>([
  `repos/${REPOSITORY}/git/matching-refs/tags/${encodeURIComponent(TAG)}`,
]);
const decision = decide(
  releasesOf(REPOSITORY),
  tags.find(({ ref }) => ref === `refs/tags/${TAG}`)?.object.sha,
  { tag: TAG, commit: COMMIT, archive, sha256: SHA256, last: LAST },
);
if (decision.kind === "refused") refuse(decision.message);
if (decision.kind === "already-published") {
  console.log(`${TAG} já está publicada, com este commit e este arquivo: não há o que fazer.`);
  process.exit();
}

const releases = `repos/${REPOSITORY}/releases`;
for (const { id } of decision.leftOver) {
  ask(["--method=DELETE", `${releases}/${id}`]);
  console.log(`Apaguei o rascunho ${id}, que sobrou de ${TAG}.`);
}

const release = { tag_name: TAG, target_commitish: COMMIT };
// GitHub may choose another start for the notes, when it is not told.
const { body } = ask<{ body: string }>(["--method=POST", `${releases}/generate-notes`], {
  ...release,
  previous_tag_name: LAST || undefined,
});
const { id } = ask<{ id: number }>(["--method=POST", releases], {
  ...release,
  name: TAG,
  body,
  draft: true,
  prerelease: version.startsWith("0."),
});
console.log(`Criei o rascunho ${id}.`);

for (const { name, sha256 } of built) {
  const { digest } = ask<{ digest: string | null }>([
    "--method=POST",
    "--header=Content-Type: application/octet-stream",
    `--input=${join(dist, name)}`,
    `https://uploads.github.com/${releases}/${id}/assets?name=${name}`,
  ]);
  if (digest !== `sha256:${sha256}`)
    refuse(`O GitHub recebeu outro ${name}. Nada foi publicado: repita o job.`);
}

const { html_url } = ask<{ html_url: string }>(["--method=PATCH", `${releases}/${id}`], {
  draft: false,
});
console.log(`Publiquei ${TAG}: ${html_url}`);

function refuse(message: string): never {
  console.error(message);
  process.exit(1);
}
