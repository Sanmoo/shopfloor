import { assert, expect, type TestContext } from "vitest";
import { git } from "../git.ts";
import { type Working, working } from "./working.ts";

/** An activity of W1 that stops in the middle, and goes on in S2. The steps of the three features about it. */
export async function interrupted(t: TestContext) {
  const place = await working(t, {
    "README.md": "shop\n",
    "old.txt": "old\n",
    "src/pay.ts": "one\n",
  });
  return {
    ...place,
    /** The commits, by the name that they have in the scenario. */
    commits: {} as Record<string, string>,
    /** What was in S1. */
    left: "",
    preserved: { kind: "nothing" },
    recovery: [] as readonly { readonly text: string }[],
  };
}
export type Interrupted = Awaited<ReturnType<typeof interrupted>>;

const factory = "Factory <factory@users.noreply.invalid>";
/** The commit that the next sandbox would get. */
export const lastOf = ({ changeOf }: Working) =>
  changeOf().occurrences.at(-1)!.points.at(-1)!.commit;
export const makerOf = ({ folderOf }: Working, commit: string) =>
  git(folderOf(777), ["show", "--no-patch", "--format=%an <%ae>", commit]);

export function works(world: Interrupted, repository: string) {
  assert(repository === world.state.repositories[0]!.name);
}

export const makes =
  (...names: readonly string[]) =>
  async ({ inside, commits }: Interrupted) => {
    for (const name of names)
      commits[name] = await inside(
        `echo ${name} > ${name}.txt; git add ${name}.txt; git commit --quiet -m ${name}; git rev-parse HEAD`,
      );
  };

export async function stops(world: Interrupted) {
  world.left = await world.filesIn("S1", "tmp");
  world.preserved = await world.preserve();
}

export async function goesOn(world: Interrupted) {
  world.vanish("S1");
  const ready = await world.prepare({ attempt: 2, sandbox: "S2" });
  assert(ready.kind === "ready", ready.kind);
  world.recovery = ready.recovery;
}

/** In the text, each commit has the name of the scenario. */
export function reads({ recovery, commits }: Interrupted, rows: readonly (readonly string[])[]) {
  expect(recovery.map(({ text }) => text)).toEqual(
    rows.map(([text]) =>
      text!
        .replace(/loose\/(\w+)/, (_, name: string) => `loose/${commits[name]}`)
        .replace(
          /\bcommit ([a-z]\d)\b/g,
          (_, name: string) => `commit ${commits[name]!.slice(0, 7)}`,
        ),
    ),
  );
}

export async function isByFactory(world: Working, commit: string) {
  expect(await makerOf(world, commit)).toBe(factory);
}
