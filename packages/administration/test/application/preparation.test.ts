import { expect, test } from "vitest";
import { createPreparation } from "../../src/application/preparation.ts";
import { folderInMemory } from "../doubles/installation-folder.ts";

const socket = { kind: "fits", path: "/factory/run/controller.sock" } as const;
const everything = ["credentials", "config.yaml"];

async function prepareUntil(last: number) {
  const files = new Map<string, string | null>();
  const writes = { done: 0, last };
  const prepare = () =>
    createPreparation("/factory", socket, folderInMemory(files, writes)).prepare();
  const fell = await prepare().then(
    () => false,
    () => true,
  );
  writes.last = Number.POSITIVE_INFINITY;
  return { files, writes, prepare, fell };
}

test("`prepare` writes twice", async () => {
  expect((await prepareUntil(Number.POSITIVE_INFINITY)).writes.done).toBe(everything.length);
});

test.each([0, 1, 2])(
  "`prepare` that falls after %i writes, repeated, creates only what is missing",
  async (last) => {
    const { files, prepare, fell } = await prepareUntil(last);
    expect(fell).toBe(last < everything.length);
    expect([...files.keys()]).toEqual(everything.slice(0, last).map((name) => `/factory/${name}`));

    expect(await prepare()).toEqual({
      kind: "prepared",
      created: everything.slice(last),
      kept: everything.slice(0, last),
    });
  },
);
