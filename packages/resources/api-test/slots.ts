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
};

const ownerOf = (unit: string): Owner => ({ type: "work", unit });
const s1 = { id: "s1", owner: ownerOf("W1") };
const s2 = { id: "s2", owner: ownerOf("W2") };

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
    ended: {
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

/** `limit`: how many slots there are from now on. null: there is no Configuration. */
export type SlotsControls = { limit: number | null; isStopping: boolean };

type Unavailable = Extract<Reason["code"], "no-slot" | "withheld" | "not-configured">;
const texts: Readonly<Record<Unavailable, string>> = {
  "no-slot": "Todas as Vagas estão ocupadas.",
  withheld: "A Instalação está parando.",
  "not-configured": "A Instalação não tem Configuração vigente.",
};

export function slotsStandIn(limit: number): Slots & SlotsControls {
  const kept = new Map<string, { readonly unit: string; readonly state: "granted" | "ended" }>();
  const unavailable = (code: Unavailable) =>
    ({ kind: "unavailable", reason: { code, text: texts[code] } }) as const;
  return {
    limit,
    isStopping: false,
    async request({ id, owner: { unit } }) {
      const known = kept.get(id);
      if (known) return { kind: known.unit === unit ? known.state : "conflict" };
      if (this.isStopping) return unavailable("withheld");
      if (this.limit === null) return unavailable("not-configured");
      const taken = [...kept].filter(([, { state }]) => state === "granted");
      const [active] = taken.find(([, other]) => other.unit === unit) ?? [];
      if (active !== undefined) return { kind: "owner-active", id: active };
      if (taken.length >= this.limit) return unavailable("no-slot");
      kept.set(id, { unit, state: "granted" });
      return { kind: "granted" };
    },
    read: async ({ id }) => ({ kind: kept.get(id)?.state ?? "unknown" }),
    async end({ id, owner: { unit } }) {
      const known = kept.get(id);
      if (known && known.unit !== unit) return { kind: "conflict" };
      kept.set(id, { unit, state: "ended" });
      return { kind: "ended" };
    },
  };
}
