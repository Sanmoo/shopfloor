import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ImageList, PreparationView } from "../src/api/image-list.ts";
import type { ImagePreparation } from "../src/api/types.ts";

type Listed = Awaited<ReturnType<ImageList["list"]>>;

/** W1 has the only slot, in the provider `main`. It is 10:00:00 of 2026-12-28. */
export type ImageListSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<ImageList>;
  /** W1 asks for an image, and it is constructed and verified. */
  prepare: () => Promise<ImagePreparation>;
  /** The same, up to the script, which is running. */
  construct: () => Promise<void>;
  /** The same, and the script fails and prints `broken`. */
  refuse: () => Promise<void>;
  /** At that time W1 gets a sandbox of that image, and an hour later it is over. */
  openSandbox: (image: ImagePreparation, time: string) => Promise<void>;
  endSandbox: () => Promise<void>;
  /** W1 is cancelled before what was saved is usable, and W2 constructs it again, up to the script. Gives back the name that was saved. */
  abandon: () => Promise<string>;
  /** Somebody erased from the provider what was constructed, and W1 asks for the image again. */
  loseObject: () => Promise<void>;
  /** The team applies a Configuration. `other-account`: the same provider, in another project. */
  configure: (provider: "main" | "none" | "other-account" | "other-region") => void;
};

type Seen = Omit<PreparationView, "image" | "preparation" | "object"> & { readonly object?: null };
/** Of a preparation that is ready, and that nobody used. */
const unused = {
  provider: "main",
  leftovers: [],
  state: "ready",
  step: null,
  refusal: null,
  outOfReach: false,
  lastUsedAt: null,
  inUse: false,
} as const satisfies Seen;
const underWay = { ...unused, state: "under-way", step: "construct", object: null } as const;

/** `object` null: it has no name in the provider. The others are new in each construction. */
async function listed(images: ImageList, expected: readonly Seen[]): Promise<Listed> {
  const answer = await images.list();
  assert.deepEqual(
    answer.preparations.map(({ image: _image, object, ...view }) => ({
      ...view,
      hasObject: object !== null,
    })),
    expected.map(({ object, ...view }, index) => ({
      preparation: index + 1,
      ...view,
      hasObject: object !== null,
    })),
  );
  const [first] = answer.preparations;
  assert(answer.preparations.every(({ image }) => image === first?.image));
  return answer;
}

export const imageListContractTests = contractTests<ImageList, ImageListSetup>(
  "image-list",
  "provided",
  {
    list: {
      read: {
        "none yet": async ({ open }) => await listed(await open(), []),
        "one that is being constructed, by a machine that needs it": async (setup) => {
          await setup.construct();
          return await listed(await setup.open(), [{ ...underWay, inUse: true }]);
        },
        "one that is ready, and nobody used": async (setup) => {
          const image = await setup.prepare();
          const answer = await listed(await setup.open(), [unused]);
          const [first] = answer.preparations;
          assert.deepEqual({ image: first?.image, preparation: 1 }, image);
          return answer;
        },
        "one in use, and when it was, after it is over": async (setup) => {
          const image = await setup.prepare();
          let answer: Listed | undefined;
          for (const time of ["12:00:00", "14:00:00"]) {
            await setup.openSandbox(image, time);
            const lastUsedAt = `2026-12-28T${time}.000Z`;
            await listed(await setup.open(), [{ ...unused, lastUsedAt, inUse: true }]);
            await setup.endSandbox();
            answer = await listed(await setup.open(), [{ ...unused, lastUsedAt }]);
          }
          return answer!;
        },
        "one that was refused": async (setup) => {
          await setup.refuse();
          const refusal = { type: "construction-failed", output: "broken", minutes: null } as const;
          return await listed(await setup.open(), [
            { ...unused, state: "refused", refusal, object: null },
          ]);
        },
        "one that is constructed again, and what the first time left in the provider": async (
          setup,
        ) => {
          const leftovers = [await setup.abandon()];
          return await listed(await setup.open(), [{ ...underWay, leftovers, inUse: true }]);
        },
        "one that is gone from the provider, and the next one": async (setup) => {
          await setup.prepare();
          await setup.loseObject();
          return await listed(await setup.open(), [
            { ...unused, state: "absent" },
            { ...underWay, inUse: true },
          ]);
        },
        "out of reach, while the Configuration does not have its account": async (setup) => {
          await setup.prepare();
          const images = await setup.open();
          for (const provider of ["none", "other-account", "other-region"] as const) {
            setup.configure(provider);
            await listed(images, [{ ...unused, outOfReach: true }]);
          }
          setup.configure("main");
          return await listed(images, [unused]);
        },
      },
    },
  },
);

/** `kept`: what it lists from now on. */
export function imageListStandIn(): ImageList & { kept: readonly PreparationView[] } {
  return {
    kept: [],
    async list() {
      return { kind: "read", preparations: this.kept };
    },
  };
}
