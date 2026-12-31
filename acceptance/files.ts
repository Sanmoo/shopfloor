import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

/** Every file inside `folder`, by its path from there. */
export async function filesIn(folder: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isFile()) files.set(relative(folder, path), await readFile(path, "utf8"));
  }
  return files;
}
