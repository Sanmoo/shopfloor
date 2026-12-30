import { lstatSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import {
  changeAroundActivityStandIn,
  type CommitFiles,
} from "../../../api-test/change-around-activity.ts";
import { copyOfCode } from "../../../src/adapters/agent-process/code-copy.ts";

/** `records/copies/0`, where `records` is itself a link. Beside `copies` there is a login. */
async function prepare(files: CommitFiles) {
  const root = await mkdtemp(join(tmpdir(), "code-copy-"));
  onTestFinished(() => rm(root, { recursive: true }));
  const into = join(root, "records/copies/0");
  await mkdir(join(root, "disk/copies/0"), { recursive: true });
  await symlink("disk", join(root, "records"));
  for (const folder of ["login", "copies/01"]) {
    await mkdir(join(root, "disk", folder));
    await writeFile(join(root, "disk", folder, "settings.json"), "token");
  }
  const change = changeAroundActivityStandIn();
  change.commits.set("c1", files);
  return { change, request: { unit: "u1", repository: "acme/shop", commit: "c1", into } };
}

test("no link of the copy leaves it, and the ones inside stay", async () => {
  const inside: CommitFiles = {
    "docs/rules.md": "Rules",
    "CLAUDE.md": { link: "docs/rules.md" },
    "tools/plan/SKILL.md": "Plan",
    ".agents/skills/plan": { link: "../../tools/plan" },
  };
  const outside: CommitFiles = {
    "AGENTS.md": { link: "/login/settings.json" },
    "AGENTS.override.md": { link: "../../login/settings.json" },
    "docs/AGENTS.md": { link: "../../../login/settings.json" },
    "docs/CLAUDE.md": { link: "AGENTS.md" },
    "docs/beside.md": { link: "../../01/settings.json" },
    up: { link: "../.." },
    "docs/through.md": { link: "../up/login/settings.json" },
    ".agents/skills/spy": { link: "../../../../login" },
    ".pi/skills/spy/SKILL.md": { link: "../../../../../login/settings.json" },
    "missing.md": { link: "docs/missing.md" },
    "loop.md": { link: "loop.md" },
  };
  const { change, request } = await prepare({ ...inside, ...outside });
  expect(await copyOfCode(change, request)).toEqual({ kind: "copied" });
  const isThere = (path: string) =>
    lstatSync(join(request.into, path), { throwIfNoEntry: false }) !== undefined;
  expect(Object.keys({ ...inside, ...outside }).filter(isThere)).toEqual(Object.keys(inside));
});

test("a link leaves the copy also when a name is not UTF-8", async () => {
  const { change, request } = await prepare({ "a.ts": "one" });
  const inCopy = (path: string) => Buffer.from(join(request.into, path), "latin1");
  await mkdir(inCopy("função"));
  await symlink("/login/settings.json", inCopy("função/AGENTS.md"));
  await symlink("/login/settings.json", inCopy("função.md"));
  // A name that the other one would become.
  await writeFile(join(request.into, "fun\ufffd\ufffdo.md"), "Mine");
  expect(await copyOfCode(change, request)).toEqual({ kind: "copied" });
  expect(readdirSync(inCopy("função"))).toEqual([]);
  expect(readdirSync(request.into, "latin1")).not.toContain("função.md");
});

test("the copy has an empty folder .git", async () => {
  const { change, request } = await prepare({ "a.ts": "one" });
  await copyOfCode(change, request);
  expect(readdirSync(join(request.into, ".git"))).toEqual([]);
});

test("without the code, there is no copy", async () => {
  const { change, request } = await prepare({});
  change.readable = false;
  expect(await copyOfCode(change, request)).toEqual({ kind: "inconclusive" });
  expect(readdirSync(request.into)).toEqual([]);
});
