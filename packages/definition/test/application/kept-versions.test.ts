import { describe, expect, test, vi } from "vitest";
import { sha256 } from "../../src/adapters/contents.ts";
import { readDefinition } from "../../src/adapters/definition.ts";
import type { DefinitionVersion } from "../../src/api/types.ts";
import {
  createKeptVersions,
  type Damage,
  type KeptVersions,
} from "../../src/application/kept-versions.ts";
import type { KeptVersion } from "../../src/domain/version.ts";
import {
  changed,
  example,
  type ExampleFile,
  type ExampleFiles,
  withFile,
  without,
} from "../domain/example.ts";
import { contentsInMemory } from "../doubles/contents.ts";
import { versionsInMemory } from "../doubles/records.ts";
import { sourceInMemory, type SourceState } from "../doubles/source.ts";
import { endless } from "../doubles/writes.ts";

const source = "acme/factory-definition";
const [c1, c2] = ["1".repeat(40), "2".repeat(40)];
const first: DefinitionVersion = `${source}@${c1}`;
const second: DefinitionVersion = `${source}@${c2}`;
const script = "skills/tdd/scripts/run.sh";
const prompt = "prompts/build.md";
const digestOf = (path: string, files = example) => sha256(files[path]!.content);

/** `c1` is the example, and is already kept. In `c2` two files are others. */
async function installation() {
  const writes = endless();
  const bytes = new Map<string, Uint8Array>();
  const kept = new Map<DefinitionVersion, KeptVersion>();
  const contents = contentsInMemory(bytes, writes);
  const commits: Record<string, ExampleFiles> = {
    [c1]: example,
    [c2]: changed(prompt, "Implemente", "Faça", withFile(script, { content: "npm run test:ci\n" })),
  };
  const state: SourceState = { tips: {}, commits, problem: null, wait: async () => {} };
  const damages: Damage[] = [];
  /** Again over the same records, as another process. */
  const create = () =>
    createKeptVersions({
      versions: versionsInMemory(kept, writes),
      contents,
      source: sourceInMemory(state),
      readDefinition,
      sha256,
      reportDamage: (damage) => void damages.push(damage),
    });
  const keep = (service: KeptVersions, commit: string) => {
    const files = Object.entries(commits[commit]!);
    return service.keep({
      source,
      commit,
      files: files.map(([path, { kind = "file" }]) => ({ path, kind, size: 0 })),
      contents: new Map(files.map(([path, { content }]) => [path, Buffer.from(content)])),
    });
  };
  await keep(create(), c1);
  Object.assign(writes, endless());
  return { writes, bytes, kept, contents, commits, state, damages, create, keep };
}

type Installation = Awaited<ReturnType<typeof installation>>;

const repair = (service: KeptVersions) => service.repair({ source, commit: c1, startedAt: 0 });

function damage({ bytes }: Installation) {
  bytes.set(digestOf(prompt), Buffer.from("another"));
  bytes.delete(digestOf(script));
}

describe.each<{
  name: string;
  before?: (installation: Installation) => void;
  act: (service: KeptVersions, installation: Installation) => Promise<unknown>;
  /** It can be read only after the last write. */
  version: DefinitionVersion;
  count: number;
}>([
  { name: "keeping", act: (service, { keep }) => keep(service, c2), version: second, count: 3 },
  { name: "repairing", before: damage, act: repair, version: first, count: 2 },
])("$name", ({ before, act, version, count }) => {
  test.each([...Array(count + 1).keys()])("a fall after %i writes, and once more", async (last) => {
    const place = await installation();
    const { writes, bytes, kept, damages, create } = place;
    const definition = (await create().load(first))!.definition;
    before?.(place);
    writes.last = last;
    await act(create(), place).catch(() => undefined);
    expect(writes.done).toBe(last);

    Object.assign(writes, endless());
    const service = create();
    await service.recover();
    const mentioned = [...kept.values()].flatMap(({ files }) => files.map(({ digest }) => digest));
    expect([...bytes.keys()].filter((digest) => !mentioned.includes(digest))).toEqual([]);
    const isDone = last === count;
    const loaded = await service.load(version).catch(() => undefined);
    expect(loaded !== undefined).toBe(isDone);
    // A version only exists after its files: it is never kept and damaged.
    expect(damages.map((damaged) => damaged.version)).not.toContain(second);
    // What was read before gives the same.
    const isWhole = version !== first || isDone;
    expect((await service.load(first))?.definition).toEqual(isWhole ? definition : undefined);

    await act(service, place);
    expect((await create().load(version))?.kept.version).toBe(version);
  });
});

test("a version that is kept again, also twice at once, stays as it is", async () => {
  const { writes, kept, create, keep } = await installation();
  const service = create();
  await keep(service, c1);
  expect(writes.done).toBe(0);

  await Promise.all([keep(service, c2), keep(service, c2)]);
  expect([...kept.keys()]).toEqual([first, second]);
});

test.each<{ what: string; files: ExampleFiles; names: string }>([
  { what: "another content", files: withFile(prompt, { content: "x" }), names: `\`${prompt}\`` },
  {
    what: "another mode",
    files: withFile(script, { content: "npm test\n" }),
    names: `\`${script}\``,
  },
  { what: "a file less", files: without(prompt), names: `\`${prompt}\`` },
  {
    what: "a file more, and another one with another name",
    files: withFile(
      "prompts/a.md",
      { content: "x" },
      {
        ...without(prompt),
        "prompts/b.md": example[prompt] as ExampleFile,
      },
    ),
    names: `\`${prompt}\`, \`prompts/b.md\`, \`prompts/a.md\``,
  },
])("a commit with $what repairs nothing", async ({ files, names }) => {
  const place = await installation();
  damage(place);
  place.commits[c1] = files;
  const service = place.create();

  expect(await repair(service)).toEqual({
    kind: "not-read",
    problem: {
      severity: "inconclusive",
      code: "not-read",
      message: `O commit \`${c1}\` não é mais igual à cópia guardada, em ${names}. Nada foi regravado.`,
      fix: "Se nenhum Trabalho usa esta versão, aplique outra.",
      affected: [],
      path: null,
      file: null,
      line: null,
      column: null,
    },
  });
  expect(place.writes.done).toBe(0);
  expect(await service.load(first)).toBe(undefined);
});

test("a source that stops answering after the list repairs nothing", async () => {
  const place = await installation();
  damage(place);
  const problem = { code: "not-read" } as SourceState["problem"];
  let calls = 0;
  place.state.wait = async () => {
    calls += 1;
    if (calls === 2) place.state.problem = problem;
  };

  expect(await repair(place.create())).toEqual({ kind: "not-read", problem });
  expect(place.writes.done).toBe(0);
});

test("a reading that fails is not a damaged copy, and the next reading tries again", async () => {
  const { contents, damages, create } = await installation();
  vi.spyOn(contents, "read").mockRejectedValueOnce(new Error("EMFILE"));
  const service = create();

  const both = await Promise.allSettled([service.load(first), service.load(first)]);
  expect(both.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
  expect(damages).toEqual([]);
  expect((await service.load(first))?.kept.version).toBe(first);
});

test("what nobody kept is a defect of who asks", async () => {
  const service = (await installation()).create();
  const copy = (version: DefinitionVersion, folder: string) =>
    service.copyFolder({ version, folder, into: "/nowhere" });

  await expect(service.load(second)).rejects.toThrow("was never kept");
  await expect(copy(second, "skills/tdd")).rejects.toThrow("was never kept");
  await expect(copy(first, "skills/td")).rejects.toThrow("has no folder skills/td");
});

test.each([
  { what: "the language", files: without("factory.yaml") },
  { what: "a component", files: changed("agents/builder.yaml", "tools:", "tool:") },
])("a text with an error in $what is never read as if it were whole", async ({ files }) => {
  const { commits, create, keep } = await installation();
  commits[c2] = files;
  await expect(keep(create(), c2)).rejects.toThrow("with an error in its text");
});

test("what was just kept has to be readable", async () => {
  const { bytes, contents, create, keep } = await installation();
  vi.spyOn(contents, "add").mockImplementation(
    async (content) => void bytes.delete(sha256(content)),
  );
  await expect(keep(create(), c2)).rejects.toThrow("was damaged while kept");
});
