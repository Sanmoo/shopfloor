import { mkdir, readdir, readFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { writeDurably } from "@factory/shared/files";
import { describe } from "@factory/shared/log";
import type { InstallationFolder } from "../application/ports.ts";

export const installationFolder: InstallationFolder = {
  // By the name: a link that leads nowhere is also of the team.
  has: async (path) => (await readdir(dirname(path))).includes(basename(path)),
  async createFolder(path) {
    await mkdir(path, { mode: 0o700 });
  },
  write: writeDurably,
  async read(path) {
    try {
      return { kind: "read", content: await readFile(path, "utf8") };
    } catch (error) {
      const isMissing = (error as NodeJS.ErrnoException).code === "ENOENT";
      return { kind: "unreadable", reason: isMissing ? "o arquivo não existe" : describe(error) };
    }
  },
};
