import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  changeAroundActivityContractTests,
  changeAroundActivityStandIn,
} from "../../api-test/change-around-activity.ts";

changeAroundActivityContractTests("stand-in", async (t) => {
  const change = changeAroundActivityStandIn();
  const unit = "u1";
  let sandboxes = 0;
  const commit = (files: Parameters<typeof change.commits.set>[1]) => {
    const name = `c${change.commits.size + 1}`;
    change.commits.set(name, files);
    return name;
  };
  return {
    open: async () => change,
    activity: { unit, run: "r1", position: "0", attempt: 1 },
    moveTarget: async ({ code, declaration }) => {
      change.target = commit(code);
      change.declarations.set(change.target, declaration);
      return change.target;
    },
    commit: async (files) => ({ unit, repository: "acme/shop", commit: commit(files) }),
    keepPoint: async (files) => {
      const point = commit(files);
      change.points.set(unit, point);
      return point;
    },
    folder: async () => {
      const folder = await mkdtemp(join(tmpdir(), "code-"));
      t.onTestFinished(() => rm(folder, { recursive: true }));
      return folder;
    },
    sandbox: async () => `sb${++sandboxes}`,
    readIn: async (sandbox, path) => change.sandboxes.get(sandbox)!.get(path)!,
    writeIn: async (sandbox, path, text) => void change.sandboxes.get(sandbox)!.set(path, text),
    commitIn: async (sandbox, _checkout, files) => change.commitIn(sandbox, files),
    commitAloneIn: async (sandbox, _checkout, files) => change.commitIn(sandbox, files, true),
    silence: async (sandbox) => void change.silent.add(sandbox),
    answersAgain: async (sandbox) => void change.silent.delete(sandbox),
    vanish: async (sandbox) => void change.gone.add(sandbox),
    refuse: async (sandbox) => void change.refusing.add(sandbox),
    cannotRead: async () => void (change.readable = false),
    readsAgain: async () => void (change.readable = true),
    endUnit: async () => void change.over.add(unit),
  };
});
