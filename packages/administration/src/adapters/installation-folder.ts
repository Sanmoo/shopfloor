import { lstat, mkdir, readdir, readFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { writeDurably } from "@factory/shared/files";
import { describe } from "@factory/shared/log";
import type { InstallationFolder } from "../application/ports.ts";

const unreadable = (reason: string) => ({ kind: "unreadable", reason }) as const;

export const installationFolder: InstallationFolder = {
  // By the name: a link that leads nowhere is also of the team.
  has: async (path) => (await readdir(dirname(path))).includes(basename(path)),
  async createFolder(path) {
    await mkdir(path, { mode: 0o700 });
  },
  write: writeDurably,
  async read(path) {
    try {
      const stat = await lstat(path);
      if (stat.isSymbolicLink()) return unreadable("ele é um link");
      if (!stat.isFile()) return unreadable("ele não é um arquivo comum");
      if (stat.size > 64 * 1024) return unreadable("ele tem mais de 64 KiB");
      return { kind: "read", content: await readFile(path) };
    } catch (error) {
      const isMissing = (error as NodeJS.ErrnoException).code === "ENOENT";
      return isMissing
        ? { kind: "missing", reason: "o arquivo não existe" }
        : unreadable(describe(error));
    }
  },
};
