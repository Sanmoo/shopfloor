import {
  constructionSeconds,
  imageReason,
  imagesContractTests,
  imagesStandIn,
  type Trouble,
  verificationSeconds,
} from "../../api-test/images.ts";
import type { Images } from "../../src/api/images.ts";
import { markedKey } from "../doubles/provider-world.ts";
import { begun, type resourcesFor, s1, withSlot } from "./resources.ts";

type Obtain = Images["obtain"];
type Request = Parameters<Obtain>[0];
type Answer = Awaited<ReturnType<Obtain>>;

imagesContractTests("stand-in", async () => {
  const images = imagesStandIn();
  const ready = images.respond;
  const wait = (code: Parameters<typeof imageReason>[0]): Answer => ({
    kind: "wait",
    reason: imageReason(code),
  });
  const problems = [
    { path: ".factory-sandbox/program", code: "reserved-name", text: "" },
    { path: "link", code: "not-a-file", text: "" },
    { path: "Dockerfile", code: "no-dockerfile", text: "" },
  ] as const;
  let slot = { id: "s1", unit: "W1" };
  let constructions = 0;
  let readings = 0;
  let passed = Number.NaN;
  let hindrance: Trouble | "withheld" | "previous-not-ceased" | undefined;
  /** The test puts these words in its mouth: the stand-in decides nothing by itself. */
  function refusal({ files: all, slot: asked, owner: { unit } }: Request): Answer | undefined {
    if (all.some(({ content }) => content === null)) return { kind: "invalid", problems };
    if (asked !== slot.id || unit !== slot.unit) return { kind: "slot-unusable" };
    if (hindrance === "withheld" || hindrance === "previous-not-ceased") return wait(hindrance);
    return undefined;
  }
  async function progress(request: Request): Promise<Answer> {
    if (Number.isNaN(passed)) {
      passed = 0;
      if (hindrance === undefined) constructions += 1;
      return wait("constructing");
    }
    if (hindrance) return wait(hindrance);
    if (passed < constructionSeconds) return wait("constructing");
    if (passed < constructionSeconds + verificationSeconds) return wait("verifying");
    readings += 1;
    const answer = await ready(request);
    if (answer.kind !== "ready") throw new Error(answer.kind);
    return { kind: "ready", image: { ...answer.image, preparation: constructions } };
  }
  images.respond = async (request) => refusal(request) ?? (await progress(request));
  return {
    open: async () => images,
    pass: async (seconds) => void (passed += seconds),
    trouble: (trouble) => void (hindrance = trouble),
    stop: () => void (hindrance = "withheld"),
    passSlot: async () => void (slot = { id: "s2", unit: "W2" }),
    openSandbox: async () => void (hindrance = "previous-not-ceased"),
    eraseObjects: () => void (passed = Number.NaN),
    constructions: () => constructions,
    readings: () => readings,
  };
});

const w2 = { type: "work", unit: "W2" } as const;

const troubles: Record<Trouble, (resources: ReturnType<typeof resourcesFor>) => void> = {
  "provider-silent": ({ world }) => void (world.isDown = true),
  "provider-limit": ({ world }) => void (world.creation = "limit"),
  "key-missing": ({ keys }) => keys.clear(),
  "other-account": ({ world }) => void world.projects.set(markedKey, "prj_999"),
  "key-refused": ({ world }) => world.projects.clear(),
};

imagesContractTests("real", async (t) => {
  const resources = await withSlot(t);
  const { clock, world, neighbors, open } = resources;
  Object.assign(world.work, { scriptSeconds: constructionSeconds, verificationSeconds });
  let { module } = resources;
  return {
    open: async () => (module = await open()).images,
    async pass(seconds) {
      await begun(resources);
      await clock.advance(seconds * 1000);
    },
    trouble: (trouble) => troubles[trouble](resources),
    stop: () => void (neighbors.operatingCondition.isStopping = true),
    async passSlot() {
      await module.slots.end(s1);
      await module.slots.request({ id: "s2", owner: w2 });
    },
    async openSandbox(image) {
      const request = { ...s1, id: "r1", slot: s1.id, image };
      await module.sandboxes.request(request);
      await clock.advance(0);
    },
    eraseObjects: () => world.objects.clear(),
    constructions: () =>
      [...world.instances.values()].filter(({ isUploaded }) => isUploaded).length,
    readings: () => world.objectReadings.length,
  };
});
