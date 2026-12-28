import { rm } from "node:fs/promises";
import {
  configurationViewContractTests,
  configurationViewStandIn,
} from "../../api-test/configuration-view.ts";
import { added, example } from "../domain/example.ts";
import { administrationFor } from "./administration.ts";

configurationViewContractTests("stand-in", async () => {
  const view = configurationViewStandIn();
  const branch = { path: "definition.branch", before: null, after: "main" };
  const piRetries = { path: "piRetries", before: null, after: "7" };
  const first = { number: 1, at: "2026-12-24T10:00:00.000Z", author: "ops" };
  const second = { number: 2, at: "2026-12-24T11:00:00.000Z", author: "ana" };
  const declared = {
    comment: { state: "applied" },
    piRetries: { state: "not-applied", changes: [piRetries] },
    "not-yaml": { state: "not-applied", changes: [] },
    missing: { state: "unreadable", reason: "o arquivo não existe" },
  } as const;
  return {
    view,
    async applyFirst() {
      view.kept = [{ ...first, changes: [branch] }];
      view.viewed = {
        kind: "read",
        revision: first,
        items: [
          { path: "definition.branch", value: "main", isDefault: false },
          { path: "piRetries", value: "5", isDefault: true },
        ],
        declared: { state: "applied" },
      };
    },
    async applySecond() {
      view.kept = [{ ...second, changes: [piRetries] }, ...view.kept];
    },
    async edit(how) {
      view.viewed = { ...view.viewed, declared: declared[how] };
    },
  };
});

configurationViewContractTests("real", async (t) => {
  const { file, clock, module, write, apply } = await administrationFor(t);
  const texts = {
    comment: added("# ours"),
    piRetries: added("piRetries: 7"),
    "not-yaml": added("piRetries: ["),
  };
  await write(example);
  return {
    view: module().configurationView,
    async applyFirst() {
      await apply("ops");
    },
    async applySecond() {
      clock.set("2026-12-24T11:00:00.000Z");
      await write(texts.piRetries);
      await apply("ana");
    },
    edit: (how) => (how === "missing" ? rm(file) : write(texts[how])),
  };
});
