import { execFileSync } from "node:child_process";
import { cp, glob, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contents, copiedFrom } from "./contents.ts";
import { archive, dist, files, repository, version } from "./release.ts";

const changes = execFileSync("git", ["status", "--porcelain"], { cwd: repository });
if (changes.length > 0) {
  console.error(`A Release sai de um commit, e há mudanças fora dele:\n${changes.toString()}`);
  process.exit(1);
}

const temporary = await mkdtemp(join(tmpdir(), "factory-release-"));
try {
  const folder = join(temporary, "releases", version);
  for (const path of copiedFrom(files, contents))
    await cp(join(repository, path), join(folder, path));
  await cp(join(repository, "packages/assembly/src/factory.mjs"), join(folder, "factory.mjs"));
  await writeFile(join(folder, "release.json"), `${JSON.stringify({ version })}\n`);

  const program = join(folder, "sandbox-program/linux-amd64/factory-sandbox");
  execFileSync("go", ["build", "-ldflags", `-X main.version=${version}`, "-o", program, "."], {
    cwd: join(repository, "packages/resources/src/adapters/sandbox-program"),
    env: { ...process.env, CGO_ENABLED: "0", GOOS: "linux", GOARCH: "amd64" },
    stdio: "inherit",
  });

  execFileSync("npm", ["ci", "--omit=dev"], { cwd: folder, stdio: "inherit" });
  const leftOut = contents.packagesLeftOut.map((name) => `node_modules/.store/${name}@*`);
  for await (const place of glob(leftOut, { cwd: folder }))
    await rm(join(folder, place), { recursive: true });

  await mkdir(dist, { recursive: true });
  // Who extracts it as root must not give the files to a user with the number of this one.
  const owner = ["--owner=0", "--group=0", "--numeric-owner"];
  execFileSync("tar", [...owner, "-czf", join(dist, archive), "-C", temporary, "releases"]);
  const sum = execFileSync("sha256sum", [archive], { cwd: dist });
  await writeFile(join(dist, `${archive}.sha256`), sum);
  console.log(`dist/${archive}\n${sum.toString()}`);
} finally {
  await rm(temporary, { recursive: true });
}
