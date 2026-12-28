import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { DeclarationCheck } from "../src/api/declaration-check.ts";
import type { DeclarationFile, DeclarationProblem } from "../src/api/types.ts";

const file = (path: string, bytes = 1): DeclarationFile => ({
  path,
  content: new Uint8Array(bytes),
  executable: false,
});

export const declarationCheckContractTests = contractTests<DeclarationCheck, DeclarationCheck>(
  "declaration-check",
  "provided",
  {
    check: {
      valid: {
        "a Dockerfile and what it copies, in any order": async (declarationCheck) => {
          const files = [file("Dockerfile"), file("setup/install.sh")];
          assert.deepEqual(await declarationCheck.check({ files }), { kind: "valid" });
          return declarationCheck.check({ files: files.toReversed() });
        },
      },
      invalid: {
        "every problem at once": async (declarationCheck) => {
          const answer = await declarationCheck.check({
            files: [
              { path: "link", content: null, executable: false },
              file("a b"),
              file(".factory-sandbox/program"),
              file("large", 262_144),
              ...Array.from({ length: 61 }, (_, n) => file(`file-${n}`)),
            ],
          });
          assert(answer.kind === "invalid");
          assert.sameDeepMembers(
            answer.problems.map(({ path, code }) => [path, code]),
            [
              ["link", "not-a-file"],
              ["a b", "bad-path"],
              [".factory-sandbox/program", "reserved-name"],
              ["Dockerfile", "no-dockerfile"],
              ["", "too-many-files"],
              ["", "too-large"],
            ],
          );
          return answer;
        },
      },
    },
  },
);

export function declarationCheckStandIn(): DeclarationCheck {
  return {
    async check({ files }) {
      const paths = files.map(({ path }) => path);
      const bytes = files.reduce((sum, { content }) => sum + (content?.length ?? 0), 0);
      const found: [code: DeclarationProblem["code"], paths: string[]][] = [
        ["not-a-file", files.filter(({ content }) => !content).map(({ path }) => path)],
        [
          "bad-path",
          paths.filter((path) => !/^(?!(.*\/)?\.\.?(\/|$))[\w.+@-]+(\/[\w.+@-]+)*$/.test(path)),
        ],
        ["reserved-name", paths.filter((path) => /^\.factory-sandbox(\/|$)/.test(path))],
        ["no-dockerfile", paths.includes("Dockerfile") ? [] : ["Dockerfile"]],
        ["too-many-files", files.length > 64 ? [""] : []],
        ["too-large", bytes > 256 * 1024 ? [""] : []],
      ];
      const problems = found.flatMap(([code, wrong]) =>
        wrong.map((path) => ({ path, code, text: `${code}: ${path}` })),
      );
      return problems.length === 0 ? { kind: "valid" } : { kind: "invalid", problems };
    },
  };
}
