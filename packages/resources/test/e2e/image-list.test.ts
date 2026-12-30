import { expect, test } from "vitest";
import { imageListContractTests, imageListStandIn } from "../../api-test/image-list.ts";
import type { PreparationView } from "../../src/api/image-list.ts";
import type { ImagePreparation } from "../../src/api/types.ts";
import { lizard } from "../neighbors.ts";
import { readyImage } from "../image.ts";
import { begun, offered, owner, s1, withSlot } from "./resources.ts";

imageListContractTests("stand-in", async () => {
  const images = imageListStandIn();
  const image = { image: "m1", preparation: 1 };
  const view: PreparationView = {
    ...image,
    provider: "main",
    object: "factory-0123456789ab-1",
    leftovers: [],
    state: "ready",
    step: null,
    refusal: null,
    outOfReach: false,
    lastUsedAt: null,
    inUse: false,
  };
  const underWay = {
    ...view,
    object: null,
    state: "under-way",
    step: "construct",
    inUse: true,
  } as const;
  const change = (own: Partial<PreparationView>) => {
    images.kept = [{ ...images.kept[0]!, ...own }];
  };
  return {
    open: async () => images,
    async prepare() {
      images.kept = [view];
      return image;
    },
    construct: async () => void (images.kept = [underWay]),
    async refuse() {
      const refusal = { type: "construction-failed", output: "broken", minutes: null } as const;
      images.kept = [{ ...view, object: null, state: "refused", refusal }];
    },
    openSandbox: async (_image, time) =>
      change({ inUse: true, lastUsedAt: `2026-12-28T${time}.000Z` }),
    endSandbox: async () => change({ inUse: false }),
    async abandon() {
      images.kept = [{ ...underWay, leftovers: ["factory-0123456789ab-0"] }];
      return "factory-0123456789ab-0";
    },
    async loseObject() {
      images.kept = [
        { ...view, state: "absent" },
        { ...underWay, preparation: 2 },
      ];
    },
    configure: (provider) => change({ outOfReach: provider !== "main" }),
  };
});

const files = [{ path: "Dockerfile", content: Buffer.from("FROM ubuntu"), executable: false }];

imageListContractTests("real", async (t) => {
  const place = await withSlot(t);
  const { clock, world, neighbors } = place;
  let { module } = place;
  const obtain = () => module.images.obtain({ owner, slot: "s1", files, supersedes: null });
  const until = (time: string) =>
    clock.advance(clock.now().until(`2026-12-28T${time}.000Z`).total("milliseconds"));
  async function construct() {
    await obtain();
    await begun(place);
  }
  let resource = "";
  return {
    async open() {
      module = await place.open();
      return module.imageList;
    },
    async prepare(): Promise<ImagePreparation> {
      await construct();
      await clock.advance(60_000);
      const answer = await obtain();
      if (answer.kind !== "ready") throw new Error(answer.kind);
      return answer.image;
    },
    async construct() {
      world.work.scriptSeconds = 600;
      await construct();
    },
    async refuse() {
      Object.assign(world.work, { exitCode: 1, errors: "broken" });
      await construct();
      await clock.advance(60_000);
    },
    async openSandbox(image, time) {
      await until(time);
      const request = { id: `r-${time}`, owner, slot: "s1", image };
      await module.sandboxes.request(request);
      await clock.advance(0);
      const answer = await module.sandboxes.request(request);
      if (answer.kind !== "ready") throw new Error(answer.kind);
      ({ resource } = answer);
    },
    async endSandbox() {
      await clock.advance(3600_000);
      await module.sandboxes.releaseUse({ resource });
      await module.sandboxPreservation.release({ resource });
      await clock.advance(10_000);
    },
    async abandon() {
      world.usableAfterSeconds = 600;
      await construct();
      await module.slots.end(s1);
      await clock.advance(60_000);
      const w2 = { type: "work", unit: "W2" } as const;
      await module.slots.request({ id: "s2", owner: w2 });
      world.work.scriptSeconds = 600;
      await module.images.obtain({ owner: w2, slot: "s2", files, supersedes: null });
      await begun(place);
      const [first, ...others] = world.saved;
      if (!first || others.length > 0) throw new Error("only the first one is saved");
      return first.object;
    },
    async loseObject() {
      world.objects.clear();
      world.work.scriptSeconds = 600;
      await construct();
    },
    configure(provider) {
      const { sandboxProviders } = neighbors;
      const main = lizard("main", 1);
      const providers = {
        main: [main],
        none: [lizard("other", 1)],
        "other-account": [{ ...main, project: "prj_999" }],
        "other-region": [{ ...main, region: "eu-west-1" }],
      };
      sandboxProviders.values = { providers: providers[provider] };
    },
  };
});

test("the use is of one image, and an image that never had a machine is not in use", async (t) => {
  const { module, images } = await offered(t);
  images.create("m2", { aggregate: readyImage(), answer: { kind: "ready" } });
  const { preparations } = await module.imageList.list();
  expect(preparations).toMatchObject([
    { image: "m1", inUse: true, lastUsedAt: "2026-12-28T10:00:00.000Z" },
    { image: "m2", inUse: false, lastUsedAt: null },
  ]);
});
