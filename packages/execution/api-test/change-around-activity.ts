import { mkdir, readdir, readFile, readlink, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ChangeAroundActivity } from "../src/api/change-around-activity.ts";

type CodeRequest = Parameters<ChangeAroundActivity["copyCode"]>[0];
/** By path. A link says where it points to. */
export type CommitFiles = Readonly<Record<string, string | { readonly link: string }>>;

export type ChangeAroundActivitySetup = {
  open: () => Promise<ChangeAroundActivity>;
  /** The unit has a new commit, with only these files. Answers which one. */
  commit: (files: CommitFiles) => Promise<Omit<CodeRequest, "into">>;
  /** A new and empty folder, which goes away with the test. */
  folder: () => Promise<string>;
  /** Something that the implementer needs and cannot read now. */
  cannotRead: () => Promise<void>;
};

export const changeAroundActivityContractTests = contractTests<
  ChangeAroundActivity,
  ChangeAroundActivitySetup
>("change-around-activity", "inverted", {
  copyCode: {
    copied: {
      "the files of that commit, with the links as links, on each empty folder": async (setup) => {
        const code = await setup.commit({
          "AGENTS.md": { link: "docs/rules.md" },
          "docs/rules.md": "Rules",
          "docs/missing.md": { link: "/no/such/file" },
        });
        await setup.commit({ "docs/rules.md": "Newer rules" });
        const change = await setup.open();
        const [first, second] = [await setup.folder(), await setup.folder()];
        await change.copyCode({ ...code, into: first });
        const answer = await change.copyCode({ ...code, into: second });
        for (const into of [first, second]) {
          assert.sameMembers(await readdir(into), ["AGENTS.md", "docs"]);
          assert.sameMembers(await readdir(join(into, "docs")), ["rules.md", "missing.md"]);
          assert.equal(await readlink(join(into, "AGENTS.md")), "docs/rules.md");
          assert.equal(await readlink(join(into, "docs/missing.md")), "/no/such/file");
          assert.equal(await readFile(join(into, "docs/rules.md"), "utf8"), "Rules");
        }
        return answer;
      },
    },
    inconclusive: {
      "it cannot read what it needs": async (setup) => {
        const code = await setup.commit({ "a.ts": "one" });
        await setup.cannotRead();
        return await (await setup.open()).copyCode({ ...code, into: await setup.folder() });
      },
    },
  },
});

/** `commits`: the files of each one. `readable`: false makes every answer inconclusive. `asked`: every request. */
export function changeAroundActivityStandIn(): ChangeAroundActivity & {
  readonly commits: Map<string, CommitFiles>;
  readable: boolean;
  readonly asked: CodeRequest[];
} {
  return {
    commits: new Map(),
    readable: true,
    asked: [],
    async copyCode(request) {
      this.asked.push(request);
      if (!this.readable) return { kind: "inconclusive" };
      const files = this.commits.get(request.commit);
      assert(files !== undefined, `the unit has no commit ${request.commit}`);
      for (const [path, content] of Object.entries(files)) {
        const file = join(request.into, path);
        await mkdir(dirname(file), { recursive: true });
        await (typeof content === "string"
          ? writeFile(file, content)
          : symlink(content.link, file));
      }
      return { kind: "copied" };
    },
  };
}
