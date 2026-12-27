import assert from "node:assert/strict";
import { cpSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { exampleRepository } from "../example-repository.ts";
import { fakeClock } from "../fake-clock.ts";
import { validate } from "../validate.ts";
import { isolation } from "./isolation.ts";
import { tests } from "./tests.ts";

const machineNeeds = join(import.meta.dirname, "../../../src/shared/machine-needs");

const hidden = "src/steering/test/domain/limit.test.ts";
const linked = "src/steering/test/domain/linked.test.ts";
const readsLimit = (path: string) => `import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

await test("the limit is two", () => {
  const text = readFileSync(new URL("${path}", import.meta.url), "utf8");
  assert.deepEqual(JSON.parse(text), { slots: 2 });
});
`;

const needsPiece = "src/shared/machine-needs/test/sandbox.test.ts";
/** The others would only cost time. */
const neededParts = ["cli", "resources", "shared", "steering"];
const planted = {
  "src/resources/domain/limit.json": '{ "slots": 2 }\n',
  [hidden]: readsLimit("../../../resources/domain/limit.json"),
  [linked]: readsLimit("./limit-link.json"),
  "src/shared/machine-needs/index.ts": readFileSync(join(machineNeeds, "index.ts"), "utf8"),
  // This machine may have the piece: the probe looks for it where it never is.
  "src/shared/machine-needs/machine.ts": readFileSync(
    join(machineNeeds, "machine.ts"),
    "utf8",
  ).replace('"bwrap"', '"/nonexistent/bwrap"'),
  [needsPiece]: `import { test } from "node:test";
import { needs } from "../index.ts";

await test("in a sandbox", needs("bubblewrap"), () => {
  throw new Error("it ran");
});
`,
};

function validateTests(root: string, mode: "ci" | "full") {
  const checks = [tests, isolation];
  return validate({ mode, base: "origin/main", root, checks, clock: fakeClock() });
}

await test(
  "only the full validation sees what is hidden, missing or forgotten",
  { timeout: 60_000 },
  async () => {
    const { root, git, commit, write } = exampleRepository(planted);
    for (const part of readdirSync(join(root, "src"))) {
      if (!neededParts.includes(part)) git("rm", "-r", "--quiet", `src/${part}`);
    }
    symlinkSync(
      "../../../resources/domain/limit.json",
      join(root, "src/steering/test/domain/limit-link.json"),
    );

    commit();
    // Without a difference to the base, the ci runs everything.
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    const ci = await validateTests(root, "ci");
    assert.deepEqual(ci.failures, []);
    assert.deepEqual(
      ci.results.flatMap(({ outcome }) => outcome.notes?.["Não rodou"] ?? []),
      [`${needsPiece} > in a sandbox: não rodou: falta bubblewrap`],
    );

    write("src/cli/broken.ts", "export const broken: string = 1;\n");
    write("tools/forgotten.test.ts", "");
    write("src/steering/test/forgotten.feature", "");
    // The two trees that are not code of the repository.
    cpSync(join(root, "tools"), join(root, "scripts/validation/example/tools"), {
      recursive: true,
    });
    cpSync(join(root, "tools"), join(root, "test/architecture/violations/tools"), {
      recursive: true,
    });

    const full = await validateTests(root, "full");
    const reasons = Object.fromEntries(full.failures.map(({ where, reason }) => [where, reason]));
    assert.deepEqual(Object.keys(reasons).toSorted(), [
      "execução isolada: tipos: src/cli",
      `${needsPiece} > in a sandbox`,
      `${hidden} > the limit is two`,
      `${linked} > the limit is two`,
      "src/steering/test/forgotten.feature",
      "tools/forgotten.test.ts",
    ]);
    assert.match(
      reasons[`${hidden} > the limit is two`] ?? "",
      /ENOENT.*src\/resources\/domain\/limit\.json/,
    );
    assert.equal(reasons[`${needsPiece} > in a sandbox`], "não rodou: falta bubblewrap");
    assert.equal(reasons["tools/forgotten.test.ts"], "devia rodar e não deixou resultado");
  },
);
