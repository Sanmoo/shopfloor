import { AsyncLocalStorage } from "node:async_hooks";
import { inspect } from "node:util";
import { expect, onTestFinished, test } from "vitest";
import type { GrantItem } from "../../src/api/access-grants.ts";
import { createAccessGrants } from "../../src/application/access-grants.ts";
import type { CredentialFiles } from "../../src/application/credential-files.ts";
import type { Grant } from "../../src/domain/grant.ts";
import { documentsInMemory } from "../doubles/documents.ts";
import { endless } from "../doubles/writes.ts";
import { neighborsOf } from "../neighbors.ts";
import { during } from "./installation.ts";

const model: GrantItem = {
  name: "model",
  purpose: "model",
  reference: "login",
  destination: "anthropic",
};
const docs: GrantItem = {
  name: "docs",
  purpose: "mcp",
  reference: "docs-key",
  destination: "docs",
};
const asked = {
  id: "g1",
  owner: { type: "work", unit: "W1" },
  items: [model, docs],
  restrictions: [],
} as const;
const granted = {
  kind: "granted",
  paths: { model: "/credentials/login", docs: "/credentials/docs-key" },
};

function installation() {
  const kept = new Map<string, Grant>();
  const writes = endless();
  const { configurationHold, reservedReferences } = neighborsOf();
  /** The private files, with what they have. */
  const files = new Map([
    ["login", "marked-login"],
    ["docs-key", "marked-docs-key"],
  ]);
  const asks: string[] = [];
  const answers: unknown[] = [];
  const credentialFiles: CredentialFiles = {
    key: async (reference) => files.get(reference) ?? null,
    async pathOf(reference) {
      asks.push(reference);
      return files.has(reference) ? `/credentials/${reference}` : null;
    },
  };
  onTestFinished(() => {
    expect(inspect([kept, answers], { depth: Infinity })).not.toContain("marked-");
  });
  /** Again over the same records, as another process. */
  function create() {
    const grants = createAccessGrants({
      grants: documentsInMemory(kept, writes),
      credentialFiles,
      configurationHold,
      reservedReferences,
    });
    return {
      ...grants,
      async grant(request: Parameters<typeof grants.grant>[0]) {
        const answer = await grants.grant(request);
        answers.push(answer);
        return answer;
      },
    };
  }
  return {
    kept,
    writes,
    configurationHold,
    reservedReferences,
    asks,
    credentialFiles,
    create,
  };
}

const takeLogin = ({ reservedReferences }: ReturnType<typeof installation>) => {
  reservedReferences.values = { references: ["login"] };
};

test("a Configuration that takes the credential while the files are looked at wins", async () => {
  const place = installation();
  during(place.credentialFiles, "pathOf", () => takeLogin(place));
  expect(await place.create().grant(asked)).toMatchObject({
    kind: "impeded",
    refusals: [{ name: "model", cause: "reserved" }],
  });
  expect(place.kept.size).toBe(0);
});

test("a new Configuration waits for the record of the grant", async () => {
  const place = installation();
  const changes: Promise<void>[] = [];
  const outside = AsyncLocalStorage.snapshot();
  let kept = -1;
  // The answer is on its way, and the team changes the Configuration.
  during(place.reservedReferences, "current", () => {
    changes.push(
      outside(() => place.configurationHold.change(() => void (kept = place.kept.size))),
    );
  });
  expect(await place.create().grant(asked)).toEqual(granted);
  await Promise.all(changes);
  expect(kept).toBe(1);
});

test.each([
  ["the files are looked at", "credentialFiles", "pathOf"],
  ["the last question is answered", "reservedReferences", "current"],
] as const)("the process ends while %s: nothing is granted", async (_name, port, call) => {
  const place = installation();
  const grants = place.create();
  during(place[port], call as never, () => grants.end({ id: "g1" }));
  expect(await grants.grant(asked)).toEqual({ kind: "ended" });
  expect(place.kept.get("g1")!.isOpen).toBe(false);
});

test("only a name inside the folder is looked for", async () => {
  const { asks, create } = installation();
  const items = [
    { ...model, reference: "../login" },
    { ...docs, reference: null },
  ];
  expect(await create().grant({ ...asked, items })).toMatchObject({
    refusals: [{ cause: "malformed" }],
  });
  expect(asks).toEqual([]);
});

test("without a Configuration it is a defect, and nothing is granted", async () => {
  const { kept, reservedReferences, create } = installation();
  reservedReferences.values = null;
  await expect(create().grant(asked)).rejects.toThrow("there is no Configuration");
  expect(kept.size).toBe(0);
});

test("a fall before or after each write: the grant is whole or is not there, and its end stays", async () => {
  for (const writes of [0, 1]) {
    const place = installation();
    place.writes.last = writes;
    await expect(
      (async () => {
        const grants = place.create();
        await grants.grant(asked);
        await grants.end({ id: "g1" });
      })(),
    ).rejects.toThrow("the process fell");
    expect([...place.kept.values()].map(({ isOpen }) => isOpen)).toEqual(
      writes === 0 ? [] : [true],
    );

    place.writes.last = Number.POSITIVE_INFINITY;
    const grants = place.create();
    expect(await grants.grant(asked)).toEqual(granted);
    expect(await grants.end({ id: "g1" })).toEqual({ kind: "ended" });
    expect(place.writes.done).toBe(2);
    // Once more: there is nothing to write.
    expect(await grants.end({ id: "g1" })).toEqual({ kind: "ended" });
    expect(place.writes.done).toBe(2);
    expect(await place.create().grant(asked)).toEqual({ kind: "ended" });
  }
});
