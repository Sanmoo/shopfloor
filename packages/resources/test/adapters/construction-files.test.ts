import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runCommand } from "@factory/shared/command";
import { expect, test, type TestContext } from "vitest";
import { constructionFilesFrom, sha256 } from "../../src/adapters/construction-files.ts";
import type { SoundFile } from "../../src/domain/recipe.ts";
import { temporaryFolder } from "../folder.ts";

const file = (path: string, text: string, executable = false): SoundFile => ({
  path,
  content: Buffer.from(text),
  executable,
});

/** Everything that the construction sees, as the `tar` of this machine leaves it: each file with its mode. */
async function contextOf(t: TestContext, files: readonly SoundFile[]) {
  const place = await temporaryFolder(t);
  const program = join(place, "factory-sandbox");
  await writeFile(program, "the program");
  const archive = join(place, "context.tar");
  await constructionFilesFrom(program).pack(files, archive);
  expect((await stat(archive)).mode & 0o777).toBe(0o600);
  const context = join(place, "context");
  await mkdir(context);
  const outcome = await runCommand({
    file: "tar",
    args: ["-xpf", archive, "-C", context],
    cwd: place,
    env: {},
    timeoutSeconds: 10,
    maxOutputBytes: 1000,
  });
  expect(outcome).toMatchObject({ kind: "exited", code: 0, stderr: "" });
  const found: Record<string, [mode: string, content: string]> = {};
  for (const entry of await readdir(context, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const path = join(entry.parentPath, entry.name);
    const mode = ((await stat(path)).mode & 0o777).toString(8);
    found[path.slice(context.length + 1)] = [mode, await readFile(path, "utf8")];
  }
  return found;
}

test("the construction sees the Declaration, what the Factory adds, and nothing more", async (t) => {
  const files = [
    file("setup/deep/run.sh", "true", true),
    file("setup/a.txt", "a"),
    file("Dockerfile", "FROM ubuntu\nUSER app"),
    file("setup/.dockerignore", "*"),
  ];
  expect(await contextOf(t, files)).toEqual({
    ".factory-sandbox/program": ["755", "the program"],
    "setup/deep/run.sh": ["755", "true"],
    "setup/a.txt": ["644", "a"],
    // Only the one of the root says what the construction ignores.
    "setup/.dockerignore": ["644", "*"],
    Dockerfile: [
      "644",
      `FROM ubuntu
USER app

COPY .factory-sandbox/program /factory/program
RUN ["/factory/program", "record"]
USER root
RUN ["/factory/program", "seal"]
ENTRYPOINT []
CMD ["/factory/program", "idle"]
`,
    ],
  });
});

test("whatever the team leaves out of the construction, the program goes", async (t) => {
  const ignored = [".dockerignore", "Dockerfile.dockerignore"];
  const files = [file("Dockerfile", "FROM ubuntu"), ...ignored.map((path) => file(path, "*"))];
  const context = await contextOf(t, files);
  for (const path of ignored) expect(context[path]).toEqual(["644", "*\n!.factory-sandbox/**\n"]);
});

test("what the Release brings is read once, and the report has to have every item", async (t) => {
  const program = join(await temporaryFolder(t), "factory-sandbox");
  const files = constructionFilesFrom(program);
  // A Release that is broken says so each time, and works as soon as it is repaired.
  await expect(files.factoryPart()).rejects.toThrow("ENOENT");
  await writeFile(program, "the program");
  const part = await files.factoryPart();
  expect(part.program).toBe(sha256("the program"));
  await writeFile(program, "another one");
  expect(await files.factoryPart()).toEqual(part);
  expect(await files.contract()).toEqual(["tmp", "docker", "workspace", "shell", "bash", "git"]);
});
