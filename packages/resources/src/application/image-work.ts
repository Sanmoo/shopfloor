import type { ConfigurationHold } from "@factory/administration/api/configuration-hold";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { SandboxProviders } from "@factory/administration/api/sandbox-providers";
import type { ResourceChanges } from "../api/resource-changes.ts";
import { retire } from "../domain/ending.ts";
import type { Image, Preparation } from "../domain/image.ts";
import type { Informed } from "../domain/informed.ts";
import {
  construct,
  constructionSeconds,
  factOf,
  isLate,
  isMet,
  refuseObject,
  sendObject,
  untoldOf,
  verify,
} from "../domain/preparation.ts";
import type { Waiting } from "../domain/reason.ts";
import type { SoundFile } from "../domain/recipe.ts";
import {
  born,
  isInForce,
  isOpen,
  isOperable,
  type Resource,
  servedBy,
} from "../domain/resource.ts";
import { change as changeIn } from "./change.ts";
import type { ConstructionFiles } from "./construction-files.ts";
import type { ReadObject } from "./image-object.ts";
import type {
  ExecutionCapacityRepository,
  ImageRepository,
  ResourceRepository,
} from "./repositories.ts";
import type { Reached, Unreached } from "./resource-work.ts";
import type { SandboxLink } from "./sandbox-link.ts";
import type { Transfers } from "./transfers.ts";

const ofImage = "image/";
export const objectOfImage = (id: string): string => `${ofImage}${id}`;
export const isOfImage = (object: string): boolean => object.startsWith(ofImage);

const verificationSeconds = 15 * 60;
const uploadSeconds = 5 * 60;
const outputBytes = 16 * 1024;
/** How long until the next look at an object that is not usable yet. */
const objectSeconds = 10;

/** What the work loop runs. `mark`: what is pending. `signal`: the loop is stopping. */
type Operation = {
  readonly name: string;
  readonly mark: string;
  run(signal: AbortSignal): Promise<Again>;
};
type Again = undefined | { waitSeconds: number };
/** A text: the step is given up, and why. */
type Turn = Again | string;
const unwanted = "nobody waits for it any more";

/** Null: the step stopped, and goes on only when somebody asks. `waiting`: what holds its auxiliary. */
export const createCarried =
  (deps: {
    readonly capacity: ExecutionCapacityRepository;
    readonly resources: ResourceRepository;
  }) =>
  ({ preparation: { sponsor, auxiliary } }: Image): { readonly waiting: Waiting | null } | null => {
    if (!isInForce(deps.capacity.find(sponsor.slot), sponsor)) return null;
    if (auxiliary === null) return { waiting: null };
    const resource = deps.resources.find(auxiliary)!;
    return isOpen(resource) && resource.ending === null ? { waiting: resource.waiting } : null;
  };

/** Takes each image to its end, one step after another, while the slot of its sponsor is in force. */
export function createImageWork(deps: {
  readonly capacity: ExecutionCapacityRepository;
  readonly images: ImageRepository;
  readonly resources: ResourceRepository;
  readonly configurationHold: ConfigurationHold;
  readonly operatingCondition: OperatingCondition;
  readonly sandboxProviders: SandboxProviders;
  readonly resourceChanges: Readonly<Record<Informed, ResourceChanges>>;
  readonly constructionFiles: ConstructionFiles;
  /** What `obtain` left to be constructed. After a fall, somebody has to ask again. */
  readonly declarations: Map<string, readonly SoundFile[]>;
  readonly carried: ReturnType<typeof createCarried>;
  readonly transfers: Transfers;
  readonly reachAccount: (resource: Resource) => Promise<Reached | Unreached>;
  readonly readObject: ReadObject;
  /** The program inside, reached with that key. */
  readonly linkOf: (reached: Reached, resource: string, instance: string) => SandboxLink;
  /** The mark of the Installation. */
  readonly mark: () => string;
  readonly newId: () => string;
  readonly now: () => string;
  /** The step was given up, and why. */
  readonly reportStop: (image: string, detail: string) => void;
}): { objects(): readonly string[]; plan(object: string): { readonly due: readonly Operation[] } } {
  const { images, resources, operatingCondition, constructionFiles, declarations, now } = deps;

  /** Of the image while its step is still in that auxiliary: what comes late changes nothing. */
  function change(
    id: string,
    auxiliary: string | null,
    decide: (current: Preparation) => Preparation,
  ) {
    const image = images.find(id)!;
    const preparation = decide(image.preparation);
    if (image.preparation.auxiliary !== auxiliary || preparation === image.preparation) return;
    // Nothing waits in between: it is still the same one.
    images.update(id, () => ({
      aggregate: { ...image, preparation },
      answer: { kind: "changed" },
    }));
  }

  /** Why it waits, for who asks. */
  const note = (id: string, auxiliary: string | null, waiting: Waiting | null) =>
    change(id, auxiliary, (current) =>
      current.waiting === waiting ? current : { ...current, waiting },
    );

  function hold(id: string, auxiliary: string | null, waiting: Waiting) {
    note(id, auxiliary, waiting);
    return { waitSeconds: 60 };
  }

  /** The owner has no other sandbox, and the auxiliary before this one is over. */
  function isClear({ sponsor, before }: Preparation): boolean {
    return (
      !resources.hasOpen(sponsor.owner) && (before === null || !isOpen(resources.find(before)!))
    );
  }

  /** Records the instance where the step will run. From there on it lives as the others do. */
  async function register(id: string): Promise<Again> {
    const { result } = await deps.configurationHold.whileUnchanged(async () => {
      const configured = await deps.sandboxProviders.current();
      // The last question: the Configuration is held, and a stop may begin at any time.
      const condition = await operatingCondition.check({ act: "start" });
      // From here on nothing waits.
      if (condition.kind === "withheld") return hold(id, null, "withheld");
      const image = images.find(id)!;
      const { sponsor, number, step } = image.preparation;
      const providers = configured.kind === "configured" ? configured.providers : [];
      // Who asks hears that the slot does not serve.
      const capacity = deps.capacity.find(sponsor.slot);
      if (servedBy(capacity, sponsor, providers) === null) return { waitSeconds: 60 };
      if (!isClear(image.preparation)) return undefined;
      const auxiliary = deps.newId();
      const request = { ...sponsor, id: null, image: { image: id, preparation: number } };
      // If it falls in between, nobody names that resource, and it ends without having been created.
      resources.create(auxiliary, {
        aggregate: born(auxiliary, request, image.provider, step),
        answer: { kind: "registered" },
      });
      change(id, null, (current) => ({ ...current, auxiliary, waiting: null }));
      return undefined;
    });
    return result;
  }

  /** The step, inside its auxiliary. All that it asks for has an identity, and after a fall it is found again. */
  async function advance(id: string, auxiliary: string, signal: AbortSignal): Promise<Again> {
    const resource = resources.find(auxiliary)!;
    const instance = resource.instance!;
    const { step, object } = images.find(id)!.preparation;
    /** The slot is in force, and the image still counts on this auxiliary. */
    function isCarried() {
      const image = images.find(id)!;
      return image.preparation.auxiliary === auxiliary && deps.carried(image) !== null;
    }
    async function goesOn() {
      const condition = await operatingCondition.check({ act: "finish" });
      return !signal.aborted && condition.kind === "allowed" && isCarried();
    }

    async function constructIn(reached: Reached): Promise<Turn> {
      const link = deps.linkOf(reached, auxiliary, instance);
      if (images.find(id)!.preparation.constructingSince === null) {
        const files = declarations.get(id)!;
        const placed = await deps.transfers.using(async (from) => {
          await constructionFiles.pack(files, from);
          return await link.unpack({ from, path: "/build/context", seconds: uploadSeconds });
        });
        if (placed.kind !== "placed") return `the files did not arrive: ${placed.detail}`;
        change(id, auxiliary, (current) => ({ ...current, constructingSince: now() }));
        // Who carries it now, in another auxiliary, still needs them.
        if (images.find(id)!.preparation.auxiliary === auxiliary) declarations.delete(id);
      }
      const command = {
        // Each auxiliary runs only this one.
        id: "construct",
        invocation: null,
        argv: ["sh", "-c", reached.provider.script],
        cwd: "/",
        seconds: constructionSeconds,
        maxOutputBytes: outputBytes,
      };
      const ran = await link.run(command, goesOn);
      if (ran.kind !== "finished") return `the script: ${ran.kind}`;
      if (ran.exitCode !== 0) return `the script ended with ${ran.exitCode}`;
      return await save();
    }

    async function save(): Promise<Turn> {
      // The key and the account may have changed since the script began.
      const reached = await deps.reachAccount(resource);
      if (typeof reached === "string") return hold(id, auxiliary, reached);
      const name = `factory-${deps.mark()}-${deps.newId()}`;
      const condition = await operatingCondition.check({ act: "finish" });
      if (signal.aborted || condition.kind === "withheld" || !isCarried()) return unwanted;
      // From here until the request leaves nothing waits.
      change(id, auxiliary, (current) => sendObject(current, name));
      const answer = await reached.provider.save(reached.access, instance, name);
      // Without an answer it may be there: from now on it is only looked for.
      if (answer.kind !== "refused") return undefined;
      const waiting = answer.cause === "limit" ? "provider-limit" : null;
      change(id, auxiliary, (current) => refuseObject(current, waiting));
      return waiting === null ? "the provider refused to save it" : { waitSeconds: 60 };
    }

    async function awaitObject(): Promise<Turn> {
      const image = images.find(id)!;
      const seen = await deps.readObject(image);
      if (seen.kind === "usable") {
        change(id, auxiliary, (current) => construct(current, seen.snapshot));
        return undefined;
      }
      if (seen.kind === "unread") return hold(id, auxiliary, seen.waiting);
      note(id, auxiliary, null);
      if (isLate(image.preparation.constructingSince!, now()))
        return "the object did not appear in time";
      return { waitSeconds: objectSeconds };
    }

    async function verifyIn(reached: Reached): Promise<Turn> {
      const link = deps.linkOf(reached, auxiliary, instance);
      const answer = await link.verify({ seconds: verificationSeconds }, goesOn);
      if (answer.kind !== "report") return "the verification: no report";
      if (!isMet(answer.items, await constructionFiles.contract())) return "the contract is unmet";
      change(id, auxiliary, verify);
      return undefined;
    }

    async function turn(): Promise<Turn> {
      if (!(await goesOn())) return unwanted;
      if (step === "construct" && object !== null) return await awaitObject();
      const reached = await deps.reachAccount(resource);
      if (typeof reached === "string") return hold(id, auxiliary, reached);
      note(id, auxiliary, null);
      return await (step === "construct" ? constructIn(reached) : verifyIn(reached));
    }

    const end = await turn();
    if (typeof end !== "string") return end;
    // When only the loop stops, the next start finds the step as it is.
    if (signal.aborted) return undefined;
    deps.reportStop(id, end);
    changeIn(resources, auxiliary, (current) => retire(current, now()));
    return undefined;
  }

  /** A stop does not wait for a step, which may take half an hour: what it was doing is found again by its identity. */
  async function advanceUntil(id: string, auxiliary: string, signal: AbortSignal): Promise<Again> {
    const { promise: stopped, resolve } = Promise.withResolvers<undefined>();
    const leave = () => resolve(undefined);
    signal.addEventListener("abort", leave);
    try {
      return await Promise.race([advance(id, auxiliary, signal), stopped]);
    } finally {
      signal.removeEventListener("abort", leave);
    }
  }

  function noticesOf(id: string, image: Image): readonly Operation[] {
    const { sponsor } = image.preparation;
    const fact = factOf(image.preparation);
    return untoldOf(image).map((name) => ({
      name: `tell-${name}`,
      mark: fact,
      async run() {
        await deps.resourceChanges[name].changed({ owner: sponsor.owner });
        // Meanwhile there may be another fact, and that one is still due.
        images.update(id, (current) => ({
          aggregate: { ...current, told: { ...current.told, [name]: fact } },
          answer: { kind: "told" },
        }));
        return undefined;
      },
    }));
  }

  function stepsOf(id: string, image: Image): readonly Operation[] {
    const { preparation } = image;
    const { state, step, auxiliary, constructingSince, object, number } = preparation;
    if (state !== "under-way" || deps.carried(image) === null) return [];
    const mark = [number, step, auxiliary, object].join("/");
    if (auxiliary === null) {
      return isClear(preparation) ? [{ name: "register", mark, run: () => register(id) }] : [];
    }
    if (!isOperable(resources.find(auxiliary)!)) return [];
    if (step === "construct" && constructingSince === null && !declarations.has(id)) return [];
    return [{ name: "advance", mark, run: (signal) => advanceUntil(id, auxiliary, signal) }];
  }

  return {
    objects: () => images.pending().map(objectOfImage),
    plan(object) {
      const id = object.slice(ofImage.length);
      const image = images.find(id)!;
      return { due: [...noticesOf(id, image), ...stepsOf(id, image)] };
    },
  };
}
