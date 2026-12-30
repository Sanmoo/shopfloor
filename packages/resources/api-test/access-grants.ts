import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { AccessGrants, GrantItem, GrantRefusal } from "../src/api/access-grants.ts";

/** `login` is a private folder, and `docs-key` and `wiki-key`, private files. */
export type AccessGrantsSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<AccessGrants>;
  /** The path of the file, or of the folder, with this name. */
  pathOf: (reference: string) => string;
  /** The file, or the folder, is not there any more. */
  remove: (reference: string) => void;
  /** It is there again. */
  restore: (reference: string) => void;
  /** The Factory itself uses this credential from now on. */
  reserve: (reference: string) => void;
};

const owner = { type: "work", unit: "W1" } as const;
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
const open: GrantItem = { name: "open", purpose: "mcp", reference: null, destination: "open" };
const asked = { id: "g1", owner, items: [model, docs], restrictions: [] };

type Answer = Awaited<ReturnType<AccessGrants["grant"]>>;
/** The name and the cause of each refusal, in the order of the items. */
const refusedIn = (answer: Answer) =>
  "refusals" in answer ? answer.refusals.map(({ name, cause }) => [name, cause]) : [];

export const accessGrantsContractTests = contractTests<AccessGrants, AccessGrantsSetup>(
  "access-grants",
  "provided",
  {
    grant: {
      granted: {
        "the path of a folder and of a file, also after a restart": async (setup) => {
          const paths = { model: setup.pathOf("login"), docs: setup.pathOf("docs-key") };
          const first = await (await setup.open()).grant(asked);
          assert.deepEqual(first, { kind: "granted", paths });
          const answer = await (await setup.open()).grant(asked);
          assert.deepEqual(answer, { kind: "granted", paths });
          return answer;
        },
        "twice at the same time": async (setup) => {
          const grants = await setup.open();
          const [first, second] = await Promise.all([grants.grant(asked), grants.grant(asked)]);
          assert.deepEqual(first, second);
          return first;
        },
        "until it ends, the same paths, whatever becomes of the files": async (setup) => {
          const grants = await setup.open();
          const first = await grants.grant(asked);
          setup.remove("login");
          setup.reserve("docs-key");
          const answer = await grants.grant(asked);
          assert.deepEqual(answer, first);
          return answer;
        },
        "a server without a credential has no path": async (setup) => {
          const restrictions = [["anthropic", "mcp:open"]];
          const items = [model, open];
          const answer = await (await setup.open()).grant({ ...asked, items, restrictions });
          assert.deepEqual(answer, { kind: "granted", paths: { model: setup.pathOf("login") } });
          return answer;
        },
        "what was missing is there now, with the same identity": async (setup) => {
          const grants = await setup.open();
          setup.remove("login");
          assert.equal((await grants.grant(asked)).kind, "next-profile");
          setup.restore("login");
          return await grants.grant(asked);
        },
        "two items with the same name throw, and nothing is granted": async (setup) => {
          const grants = await setup.open();
          let isRefused = false;
          await grants.grant({ ...asked, items: [model, { ...docs, name: "model" }] }).catch(() => {
            isRefused = true;
          });
          assert.isTrue(isRefused);
          return await grants.grant(asked);
        },
      },
      "next-profile": {
        "only the credential of the model is not there": async (setup) => {
          setup.remove("login");
          const answer = await (await setup.open()).grant(asked);
          assert.deepEqual(refusedIn(answer), [["model", "not-provisioned"]]);
          return answer;
        },
      },
      impeded: {
        "a reference that would leave the folder": async (setup) => {
          const items = [{ ...model, reference: "../login" }];
          const answer = await (await setup.open()).grant({ ...asked, items });
          assert.deepEqual(refusedIn(answer), [["model", "malformed"]]);
          return answer;
        },
        "a credential of the Factory itself": async (setup) => {
          setup.reserve("login");
          const answer = await (await setup.open()).grant(asked);
          assert.deepEqual(refusedIn(answer), [["model", "reserved"]]);
          return answer;
        },
        "a destination that one of the lists does not have, also without a credential": async (
          setup,
        ) => {
          const restrictions = [["anthropic", "mcp:open"], ["anthropic"]];
          const items = [model, open];
          const answer = await (await setup.open()).grant({ ...asked, items, restrictions });
          assert.deepEqual(refusedIn(answer), [["open", "destination-forbidden"]]);
          return answer;
        },
        "a forbidden destination, and the credential is not there: another profile would not help":
          async (setup) => {
            setup.remove("login");
            const request = { ...asked, items: [model], restrictions: [["openai"]] };
            const answer = await (await setup.open()).grant(request);
            assert.deepEqual(refusedIn(answer), [["model", "destination-forbidden"]]);
            return answer;
          },
        "the credential of a server is not there": async (setup) => {
          setup.remove("docs-key");
          const answer = await (await setup.open()).grant(asked);
          assert.deepEqual(refusedIn(answer), [["docs", "not-provisioned"]]);
          return answer;
        },
        "two refusals, and both are told": async (setup) => {
          setup.remove("login");
          setup.reserve("docs-key");
          const answer = await (await setup.open()).grant(asked);
          assert.deepEqual(refusedIn(answer), [
            ["model", "not-provisioned"],
            ["docs", "reserved"],
          ]);
          return answer;
        },
      },
      ended: {
        "it was granted, and ended": async (setup) => {
          const grants = await setup.open();
          await grants.grant(asked);
          await grants.end({ id: "g1" });
          return await (await setup.open()).grant(asked);
        },
        "its end came first, also before a restart": async (setup) => {
          await (await setup.open()).end({ id: "g1" });
          return await (await setup.open()).grant(asked);
        },
        "its end came first, and something is missing": async (setup) => {
          const grants = await setup.open();
          setup.remove("login");
          await grants.end({ id: "g1" });
          return await grants.grant(asked);
        },
      },
      conflict: {
        "the same identity with another content, and the first stays": async (setup) => {
          const grants = await setup.open();
          const first = await grants.grant(asked);
          for (const other of [
            { owner: { type: "work", unit: "W2" } as const },
            { items: [model] },
            { items: [model, { ...docs, destination: "wiki" }] },
            { items: [model, { ...docs, purpose: "model" as const }] },
            { restrictions: [["anthropic", "mcp:docs"]] },
          ]) {
            assert.equal((await grants.grant({ ...asked, ...other })).kind, "conflict");
          }
          const items = [model, { ...docs, reference: "wiki-key" }];
          const again = await setup.open();
          const answer = await again.grant({ ...asked, items });
          assert.deepEqual(await again.grant(asked), first);
          return answer;
        },
      },
    },
    end: {
      ended: {
        "of one that is open, and once more after a restart": async (setup) => {
          const grants = await setup.open();
          await grants.grant(asked);
          await grants.end({ id: "g1" });
          return await (await setup.open()).end({ id: "g1" });
        },
        "of one that nobody asked for, twice": async (setup) => {
          await (await setup.open()).end({ id: "g1" });
          return await (await setup.open()).end({ id: "g1" });
        },
        "the other one of the same owner goes on": async (setup) => {
          const grants = await setup.open();
          const other = { ...asked, id: "g2" };
          const first = await grants.grant(other);
          await grants.grant(asked);
          const answer = await grants.end({ id: "g1" });
          assert.deepEqual(await grants.grant(other), first);
          return answer;
        },
      },
    },
  },
);

type Request = Parameters<AccessGrants["grant"]>[0];
type Cause = GrantRefusal["cause"];

export type AccessGrantsControls = {
  /** Why a reference is refused. The others are private files. The form and the destination are judged for real. */
  readonly refused: Map<string, Extract<Cause, "reserved" | "not-provisioned">>;
  /** The identities of the grants that did not end. */
  readonly granted: Set<string>;
};

/** Two items with the same name throw. */
function pathsIn(items: Request["items"]) {
  const names = new Set(items.map(({ name }) => name));
  if (names.size < items.length) throw new Error("two items have the same name");
  const withFile = items.filter(({ reference }) => reference !== null);
  return Object.fromEntries(withFile.map((item) => [item.name, `/credentials/${item.reference}`]));
}

function refusalsOf({ items, restrictions }: Request, refused: AccessGrantsControls["refused"]) {
  return items.flatMap(({ name, purpose, reference, destination }) => {
    const target = purpose === "mcp" ? `mcp:${destination}` : destination;
    const isAllowed = restrictions.every((list) => list.includes(target));
    const isName = /^[\w-][\w.-]{0,63}$/.test(reference ?? (purpose === "mcp" ? "none" : ""));
    const chosen = isName ? refused.get(reference ?? "") : "malformed";
    // The file is what is looked at last.
    const isBefore = chosen === "malformed" || chosen === "reserved";
    const cause: Cause | undefined = isAllowed || isBefore ? chosen : "destination-forbidden";
    return cause ? [{ name, purpose, cause, text: `${cause}: ${name}` }] : [];
  });
}

/** The path of a credential here is `/credentials/<reference>`. */
export function accessGrantsStandIn(): AccessGrants & AccessGrantsControls {
  const refused: AccessGrantsControls["refused"] = new Map();
  const granted = new Set<string>();
  /** null: it ended before it was asked for. */
  const known = new Map<string, { readonly content: string; readonly answer: Answer } | null>();
  return {
    refused,
    granted,
    async grant(request) {
      const { id, items } = request;
      const content = JSON.stringify(request);
      const paths = pathsIn(items);
      const before = known.get(id);
      if (before && before.content !== content) return { kind: "conflict" };
      if (before !== undefined)
        return before && granted.has(id) ? before.answer : { kind: "ended" };
      const found = refusalsOf(request, refused);
      if (found.length > 0) {
        const isOfProfile = found.every(
          ({ purpose, cause }) => purpose === "model" && cause === "not-provisioned",
        );
        const refusals = found.map(({ name, cause, text }) => ({ name, cause, text }));
        return { kind: isOfProfile ? "next-profile" : "impeded", refusals };
      }
      const answer = { kind: "granted", paths } as const;
      known.set(id, { content, answer });
      granted.add(id);
      return answer;
    },
    async end({ id }) {
      if (!known.has(id)) known.set(id, null);
      granted.delete(id);
      return { kind: "ended" };
    },
  };
}
