import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { Slots } from "../src/api/slots.ts";
import type { Owner, Reason } from "../src/api/types.ts";

export type SlotsSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<Slots>;
  /** The capacity of each provider from now on, in the order of the Configuration. null: there is no Configuration. */
  configure: (capacities: readonly number[] | null) => void;
  /** The Installation begins to stop. */
  stop: () => void;
  /** W1 gets a sandbox under `s1`, and it runs. `used`: something was done there. */
  runSandbox: (use: "used" | "unused") => Promise<void>;
  /** The end of that sandbox, which is under way, is proved. Its provider still shows it, stopped. */
  stopSandbox: () => Promise<void>;
};

const ownerOf = (unit: string): Owner => ({ type: "work", unit });
const s1 = { id: "s1", owner: ownerOf("W1") };
const s2 = { id: "s2", owner: ownerOf("W2") };

/** The end of `s1` begins, with a sandbox that still runs. */
async function openEnding(setup: SlotsSetup, ...capacities: readonly number[]) {
  const slots = await openWith(setup, ...capacities);
  await slots.request(s1);
  await setup.runSandbox("unused");
  assert.equal((await slots.end(s1)).kind, "ending");
  return slots;
}

async function openWith({ configure, open }: SlotsSetup, ...capacities: readonly number[]) {
  configure(capacities);
  return await open();
}

export const slotsContractTests = contractTests<Slots, SlotsSetup>("slots", "provided", {
  request: {
    granted: {
      "the last slot, once, to one of two owners at the same time": async (setup) => {
        const slots = await openWith(setup, 1);
        const answers = await Promise.all([slots.request(s1), slots.request(s2)]);
        assert.sameMembers(
          answers.map(({ kind }) => kind),
          ["granted", "unavailable"],
        );
        return answers.find(({ kind }) => kind === "granted")!;
      },
      "of a provider after one with capacity zero": async (setup) =>
        await (await openWith(setup, 0, 1)).request(s1),
      "the same one, asked twice at the same time and after a restart": async (setup) => {
        const slots = await openWith(setup, 2);
        const answers = await Promise.all([slots.request(s1), slots.request(s1)]);
        assert.deepEqual(answers, [{ kind: "granted" }, { kind: "granted" }]);
        const reopened = await setup.open();
        const again = await reopened.request(s1);
        // Only one of the two slots was taken.
        assert.equal((await reopened.request(s2)).kind, "granted");
        return again;
      },
      "in force, also in a stop": async (setup) => {
        const slots = await openWith(setup, 1);
        await slots.request(s1);
        setup.stop();
        return await slots.request(s1);
      },
      "the same `id`, when the slot is free again": async (setup) => {
        const slots = await openWith(setup, 1);
        await slots.request(s1);
        assert.equal((await slots.request(s2)).kind, "unavailable");
        await slots.end(s1);
        return await slots.request(s2);
      },
    },
    unavailable: {
      "every slot is taken": async (setup) => {
        const slots = await openWith(setup, 1);
        await slots.request(s1);
        const answer = await slots.request(s2);
        assert.deepEqual(answer, {
          kind: "unavailable",
          reason: { code: "no-slot", text: "Todas as Vagas estão ocupadas." },
        });
        return answer;
      },
      "the capacity went to another provider, and the slot of the first one is still taken": async (
        setup,
      ) => {
        const slots = await openWith(setup, 1, 0);
        await slots.request(s1);
        setup.configure([0, 1]);
        const answer = await slots.request(s2);
        await slots.end(s1);
        assert.equal((await slots.request(s2)).kind, "granted");
        return answer;
      },
      "the Installation is stopping": async (setup) => {
        const slots = await openWith(setup, 1);
        setup.stop();
        const answer = await slots.request(s1);
        assert.deepEqual(answer, {
          kind: "unavailable",
          reason: { code: "withheld", text: "A Instalação está parando." },
        });
        return answer;
      },
      "the only slot is of an allocation that is ending": async (setup) => {
        const slots = await openEnding(setup, 1);
        const answer = await slots.request(s2);
        await setup.stopSandbox();
        assert.equal((await slots.request(s2)).kind, "granted");
        return answer;
      },
      "there is no Configuration": async ({ configure, open }) => {
        configure(null);
        const answer = await (await open()).request(s1);
        assert.deepEqual(answer, {
          kind: "unavailable",
          reason: {
            code: "not-configured",
            text: "A Instalação não tem Configuração vigente.",
          },
        });
        return answer;
      },
    },
    "owner-active": {
      "the owner has another one, also with a free slot": async (setup) => {
        const slots = await openWith(setup, 2);
        await slots.request(s1);
        const answer = await slots.request({ ...s1, id: "s3" });
        assert.deepEqual(answer, { kind: "owner-active", id: "s1" });
        return answer;
      },
    },
    "owner-ending": {
      "the other one of the owner is ending, also with a free slot": async (setup) => {
        const slots = await openEnding(setup, 2);
        const answer = await slots.request({ ...s1, id: "s3" });
        assert.deepEqual(answer, { kind: "owner-ending", id: "s1" });
        await setup.stopSandbox();
        assert.equal((await slots.request({ ...s1, id: "s3" })).kind, "granted");
        return answer;
      },
    },
    ending: {
      "its sandbox still runs": async (setup) => await (await openEnding(setup, 1)).request(s1),
    },
    ended: {
      "it is over, and the slot is free": async (setup) => {
        const slots = await openWith(setup, 1);
        await slots.request(s1);
        await slots.end(s1);
        // Its owner may have another one.
        assert.equal((await slots.request({ ...s1, id: "s3" })).kind, "granted");
        return await slots.request(s1);
      },
      "the end came before the request": async (setup) => {
        const slots = await openWith(setup, 1);
        await slots.end(s1);
        return await slots.request(s1);
      },
    },
    conflict: {
      "the `id` is of another owner, in force or over": async (setup) => {
        const slots = await openWith(setup, 2);
        await slots.request(s1);
        const other = { ...s1, owner: s2.owner };
        assert.equal((await slots.request(other)).kind, "conflict");
        await slots.end(s1);
        return await slots.request(other);
      },
    },
  },
  read: {
    granted: {
      "also after a restart": async (setup) => {
        await (await openWith(setup, 1)).request(s1);
        return await (await setup.open()).read(s1);
      },
    },
    ended: {
      "also after a restart": async (setup) => {
        const slots = await openWith(setup, 1);
        await slots.request(s1);
        await slots.end(s1);
        return await (await setup.open()).read(s1);
      },
    },
    ending: {
      "also after a restart": async (setup) => {
        await openEnding(setup, 1);
        return await (await setup.open()).read(s1);
      },
    },
    unknown: {
      "nobody asked for it, or it was refused": async (setup) => {
        const slots = await openWith(setup, 0);
        assert.equal((await slots.read(s1)).kind, "unknown");
        await slots.request(s1);
        return await slots.read(s1);
      },
    },
  },
  end: {
    ending: {
      "with a sandbox that is in use, also later": async (setup) => {
        const slots = await openWith(setup, 1);
        await slots.request(s1);
        await setup.runSandbox("used");
        assert.equal((await slots.end(s1)).kind, "ending");
        return await (await setup.open()).end(s1);
      },
      "with a sandbox that still runs, and nobody used": async (setup) =>
        await (await openEnding(setup, 1)).end(s1),
    },
    ended: {
      "with its sandbox stopped, and still in the provider": async (setup) => {
        const slots = await openEnding(setup, 1);
        await setup.stopSandbox();
        assert.equal((await slots.read(s1)).kind, "ended");
        return await slots.end(s1);
      },
      "at once, and again after a restart": async (setup) => {
        const slots = await openWith(setup, 1);
        await slots.request(s1);
        assert.equal((await slots.end(s1)).kind, "ended");
        return await (await setup.open()).end(s1);
      },
      "an unknown `id`": async (setup) => await (await openWith(setup, 1)).end(s1),
      "in a stop": async (setup) => {
        const slots = await openWith(setup, 1);
        await slots.request(s1);
        setup.stop();
        return await slots.end(s1);
      },
    },
    conflict: {
      "the `id` is of another owner, and stays as it is": async (setup) => {
        const slots = await openWith(setup, 1);
        await slots.request(s1);
        const answer = await slots.end({ ...s1, owner: s2.owner });
        assert.equal((await slots.read(s1)).kind, "granted");
        return answer;
      },
    },
  },
});

/** `limit`: how many slots there are from now on. null: there is no Configuration. `held`: the granted allocations that do not end while they are here. */
export type SlotsControls = {
  limit: number | null;
  isStopping: boolean;
  readonly held: Set<string>;
};

type Unavailable = Extract<Reason["code"], "no-slot" | "withheld" | "not-configured">;
const texts: Readonly<Record<Unavailable, string>> = {
  "no-slot": "Todas as Vagas estão ocupadas.",
  withheld: "A Instalação está parando.",
  "not-configured": "A Instalação não tem Configuração vigente.",
};

export function slotsStandIn(limit: number): Slots & SlotsControls {
  const held = new Set<string>();
  const kept = new Map<
    string,
    { readonly unit: string; readonly state: "granted" | "ending" | "ended" }
  >();
  const stateOf = (id: string) => {
    const { state } = kept.get(id)!;
    return state === "ending" && !held.has(id) ? "ended" : state;
  };
  const unavailable = (code: Unavailable) =>
    ({ kind: "unavailable", reason: { code, text: texts[code] } }) as const;
  return {
    limit,
    isStopping: false,
    held,
    async request({ id, owner: { unit } }) {
      const known = kept.get(id);
      if (known) return { kind: known.unit === unit ? stateOf(id) : "conflict" };
      if (this.isStopping) return unavailable("withheld");
      if (this.limit === null) return unavailable("not-configured");
      const taken = [...kept.keys()].filter((other) => stateOf(other) !== "ended");
      const active = taken.find((other) => kept.get(other)!.unit === unit);
      if (active !== undefined) {
        return { kind: stateOf(active) === "ending" ? "owner-ending" : "owner-active", id: active };
      }
      if (taken.length >= this.limit) return unavailable("no-slot");
      kept.set(id, { unit, state: "granted" });
      return { kind: "granted" };
    },
    read: async ({ id }) => ({ kind: kept.has(id) ? stateOf(id) : "unknown" }),
    async end({ id, owner: { unit } }) {
      if ((kept.get(id)?.unit ?? unit) !== unit) return { kind: "conflict" };
      const isOver = !kept.has(id) || stateOf(id) === "ended";
      const kind = !isOver && held.has(id) ? "ending" : "ended";
      kept.set(id, { unit, state: kind });
      return { kind };
    },
  };
}
