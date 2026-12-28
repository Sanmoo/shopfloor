import { mkdir, open, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Installation } from "@factory/administration/module";

/** What every module does with its own folder, without being created. */
export type ModuleRecords = {
  readonly createRecords: (directory: string) => void;
  readonly recordsVersion: (directory: string) => { found: number; expected: number };
};

async function sync(folder: string): Promise<void> {
  await using opened = await open(folder);
  await opened.sync();
}

/** The whole folder, at once. Fails if there is already something in the destination. */
async function move(from: string, to: string): Promise<void> {
  await rename(from, to);
  for (const folder of new Set([dirname(to), dirname(from)])) await sync(folder);
}

/** Built aside: `records/` appears whole, with its `state.json`, or does not appear. */
export async function createRecords(
  root: string,
  modules: Readonly<Record<string, ModuleRecords>>,
  installation: Installation,
): Promise<void> {
  const building = join(root, "records.new");
  await rm(building, { recursive: true, force: true });
  await mkdir(building, { mode: 0o700 });
  for (const [name, module] of Object.entries(modules)) {
    const directory = join(building, name);
    module.createRecords(directory);
    await sync(directory);
  }
  // The last one. It also syncs the folder.
  await installation.writeState(building);
  await move(building, join(root, "records"));
}

/** Everything in `records/` leaves together. */
export async function archiveRecords(root: string, name: string): Promise<void> {
  const archive = join(root, "archive");
  await mkdir(archive, { recursive: true, mode: 0o700 });
  await move(join(root, "records"), join(archive, name));
}
