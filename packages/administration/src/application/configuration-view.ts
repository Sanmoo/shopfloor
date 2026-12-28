import type { ConfigurationView, Declared } from "../api/configuration-view.ts";
import type { Checked } from "../domain/check.ts";
import { itemsOf, type Revision } from "../domain/configuration.ts";
import { changesBetween } from "../domain/document.ts";
import type { FileReading } from "../domain/situation.ts";
import type { Configurations, InstallationFolder } from "./ports.ts";

export function createConfigurationView(deps: {
  /** The path of `config.yaml`. */
  readonly file: string;
  readonly folder: InstallationFolder;
  readonly check: (content: Uint8Array) => Checked;
  readonly configurations: Configurations;
}): ConfigurationView {
  const { file, folder, check, configurations } = deps;

  function compare(found: FileReading, current: Revision | undefined): Declared {
    if (found.kind === "unreadable") return { state: "unreadable", reason: found.reason };
    const { document, refused } = check(found.content);
    if (document === current?.document) return { state: "applied" };
    const changes = changesBetween(current?.document ?? null, document, refused);
    return { state: "not-applied", changes };
  }

  return {
    async view() {
      const found = await folder.read(file);
      const current = configurations.find();
      const declared = compare(found, current);
      if (current === undefined) return { kind: "read", revision: null, items: [], declared };
      const { number, at, author, document } = current;
      return { kind: "read", revision: { number, at, author }, items: itemsOf(document), declared };
    },

    async revisions() {
      const all = configurations.all();
      const revisions = all.map(({ number, at, author, document }, index) => {
        const previous = all[index + 1]?.document ?? null;
        return { number, at, author, changes: changesBetween(previous, document, []) };
      });
      return { kind: "read", revisions };
    },
  };
}
