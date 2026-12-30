import {
  constructionSeconds,
  type Defect,
  failureReason,
  imageReason,
  imagesContractTests,
  imagesStandIn,
  printed,
  type Trouble,
  verificationSeconds,
} from "../../api-test/images.ts";
import type { Images } from "../../src/api/images.ts";
import type { ContractItem, Refusal } from "../../src/api/types.ts";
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
  let defect: Defect | undefined;
  const lastOfPrinted = printed.slice(-16 * 1024);
  const itemOf = (id: string): ContractItem => {
    const isBroken = id === "docker";
    const detail = isBroken ? lastOfPrinted : null;
    return { id, state: isBroken ? "failed" : "met", found: null, required: "", detail };
  };
  const items = ["tmp", "docker", "workspace", "shell", "bash", "git"].map(itemOf);
  const refusals: Partial<Record<Defect, Refusal>> = {
    "script fails": { type: "construction-failed", output: lastOfPrinted, minutes: null },
    "script never ends": { type: "construction-failed", output: "", minutes: 30 },
    "docker fails": { type: "contract-unmet", items },
  };
  const failures = {
    "no machine is created": "provider-failure",
    "no machine answers": "not-operable",
    "machine disappears": "step-lost",
  } as const;
  /** What the test broke, once there was time for it. */
  async function ending({ supersedes, ...request }: Request): Promise<Answer | undefined> {
    if (defect === undefined || Number.isNaN(passed) || passed < constructionSeconds)
      return undefined;
    if (defect in failures) {
      const reason = failureReason(failures[defect as keyof typeof failures]);
      [passed, defect] = [Number.NaN, undefined];
      return { kind: "failed", reason };
    }
    const { image } = (await ready({ ...request, supersedes })) as Extract<
      Answer,
      { kind: "ready" }
    >;
    const current = { ...image, preparation: constructions };
    if (supersedes?.image === current.image && supersedes.preparation === constructions) {
      [passed, defect] = [Number.NaN, undefined];
      return undefined;
    }
    return { kind: "refused", image: current, refusal: refusals[defect]! };
  }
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
  images.respond = async (request) =>
    refusal(request) ?? (await ending(request)) ?? (await progress(request));
  return {
    open: async () => images,
    pass: async (seconds) => void (passed += seconds),
    trouble: (trouble) => void (hindrance = trouble),
    breaks: (broken) => void (defect = broken),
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

const defects: Record<Defect, (resources: ReturnType<typeof resourcesFor>) => void> = {
  "script fails": ({ world }) => void Object.assign(world.work, { exitCode: 1, errors: printed }),
  "script never ends": ({ world }) => void (world.work.scriptSeconds = Number.POSITIVE_INFINITY),
  "docker fails"({ world }) {
    world.work.states["docker"] = "failed";
    world.work.details["docker"] = printed;
  },
  "no machine is created": ({ world }) => void (world.creation = "failure"),
  "no machine answers": ({ world }) => void (world.bootSeconds = Number.POSITIVE_INFINITY),
  "machine disappears"({ world }) {
    for (const instance of world.instances.values()) instance.state = "deleted";
  },
};

imagesContractTests("real", async (t) => {
  const resources = await withSlot(t);
  const { clock, world, neighbors, open } = resources;
  Object.assign(world.work, { scriptSeconds: constructionSeconds, verificationSeconds });
  let { module } = resources;
  return {
    open: async () => (module = await open()).images,
    async pass(seconds) {
      // Without a program that answers, no script begins.
      if (world.bootSeconds === 0) await begun(resources);
      await clock.advance(seconds * 1000);
    },
    trouble: (trouble) => troubles[trouble](resources),
    breaks: (defect) => defects[defect](resources),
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
