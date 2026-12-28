import { mkdir, readdir, readFile, readlink, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { controlledClock } from "@factory/shared/controlled-clock";
import { expect, test } from "vitest";
import {
  installationPreparationContractTests,
  installationPreparationStandIn,
} from "../../api-test/installation-preparation.ts";
import { openInstallation } from "../../src/module.ts";
import { temporaryFolder } from "./folder.ts";

const open = (root: string) =>
  openInstallation({ root, release: "0.1.0", clock: controlledClock("2026-12-24T10:00:00.000Z") });

installationPreparationContractTests("stand-in", async () => ({
  async openRoot(socketBytes) {
    const root = new Map<string, string | null>();
    return {
      preparation: installationPreparationStandIn(socketBytes, root),
      add: async (path, content) => void root.set(path, content),
      contents: async () => Object.fromEntries(root),
    };
  },
}));

installationPreparationContractTests("real", async (t) => ({
  async openRoot(socketBytes) {
    const folder = await temporaryFolder(t);
    const missing = socketBytes - Buffer.byteLength(join(folder, "/run/controller.sock")) - 1;
    // With two bytes in almost every character: what Linux limits are the bytes.
    const root = join(folder, "x".repeat(missing % 2) + "ã".repeat(missing / 2));
    await mkdir(root);
    return {
      preparation: open(root).preparation,
      add: (path, content) =>
        content === null ? mkdir(join(root, path)) : writeFile(join(root, path), content),
      async contents() {
        const contents: Record<string, string | null> = {};
        for (const entry of await readdir(root, { withFileTypes: true })) {
          const path = join(root, entry.name);
          contents[entry.name] = entry.isDirectory() ? null : await readFile(path, "utf8");
        }
        return contents;
      },
    };
  },
}));

test("what `prepare` creates is only of the user, and the team fills in the `config.yaml`", async (t) => {
  const root = await temporaryFolder(t);
  await open(root).preparation.prepare();

  expect((await stat(join(root, "credentials"))).mode & 0o777).toBe(0o700);
  expect((await stat(join(root, "config.yaml"))).mode & 0o777).toBe(0o600);
  expect(await readFile(join(root, "config.yaml"), "utf8")).toBe(`version: 1
definition:
  repository:
  branch:
  apply: explicit
githubApp:
  id:
  privateKey:
sandboxProviders:
  - name: main
    type: lizard
    capacity: 1
    key:
    project:
`);
});

test("a `config.yaml` that is a link to a file that is not there is also of the team", async (t) => {
  const root = await temporaryFolder(t);
  await symlink("/not/mounted/config.yaml", join(root, "config.yaml"));

  expect(await open(root).preparation.prepare()).toMatchObject({ kept: ["config.yaml"] });
  expect(await readlink(join(root, "config.yaml"))).toBe("/not/mounted/config.yaml");
});
